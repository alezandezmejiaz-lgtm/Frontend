import { inject, Injectable, signal } from '@angular/core';
import { SesionService, type CredencialSesion } from '../acceso/sesion.service';
import { apiUrl } from './api-base';
import { AsistenteError, type AsistenteId } from './asistentes.service';

export type EstadoConversacion = 'microfono desactivado' | 'conectando' | 'escuchando' | 'procesando' | 'reproduciendo' | 'finalizada' | 'error';
export interface MensajeConversacion { origen: 'asistente_ia' | 'sistema'; texto: string; }
interface SesionVoz {
  id_sesion: string;
  asistente: AsistenteId;
  vigente_hasta: string;
  limites: { duracion_maxima_ms: number };
  cliente: { ruta: string; ticket: string };
}

const procesadorPcm = `class Pcm24 extends AudioWorkletProcessor {
  process(inputs) {
    const canales = inputs[0];
    if (canales && canales[0]) this.port.postMessage(canales[0]);
    return true;
  }
}
registerProcessor('pcm24', Pcm24);`;

@Injectable({ providedIn: 'root' })
export class VozTiempoRealService {
  private readonly sesion = inject(SesionService);
  readonly estado = signal<EstadoConversacion>('microfono desactivado');
  readonly aviso = signal('');
  readonly segundosRestantes = signal(0);
  readonly mensajes = signal<MensajeConversacion[]>([]);
  readonly transcripcion = signal('');
  readonly modoCaptura = signal<'worklet' | 'hilo principal' | null>(null);
  readonly asistente = signal<AsistenteId | null>(null);
  private conexion: WebSocket | null = null;
  private flujo: MediaStream | null = null;
  private contexto: AudioContext | null = null;
  private entrada: MediaStreamAudioSourceNode | null = null;
  private procesador: AudioNode | null = null;
  private silencio: GainNode | null = null;
  private fuente: AudioBufferSourceNode | null = null;
  private readonly cola: AudioBufferSourceNode[] = [];
  private siguienteAudio = 0;
  private muestras: number[] = [];
  private fase = 0;
  private readonly fragmento = 2400;
  private reloj: ReturnType<typeof setInterval> | null = null;
  private esperaLista: ReturnType<typeof setTimeout> | null = null;
  private listaRecibida = false;
  private solicitud = 0;
  private credencial: CredencialSesion | null = null;
  private sesionVoz: SesionVoz | null = null;
  private limpiando = false;

  async iniciar(asistente: AsistenteId): Promise<void> {
    if (asistente !== 'aac-001' && asistente !== 'aac-002' && asistente !== 'aac-003') throw new AsistenteError(400, 'voz_no_disponible');
    if (this.estado() === 'conectando' || this.conexion || this.sesionVoz) return;
    const credencial = this.sesion.capturarCredencial();
    if (!credencial) throw new AsistenteError(401, 'sesion_no_valida');
    const intento = ++this.solicitud;
    this.mensajes.set([]);
    this.transcripcion.set('');
    this.aviso.set('');
    this.asistente.set(asistente);
    this.estado.set('conectando');
    this.credencial = credencial;
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl(`/asistentes/${asistente}/voz/sesiones`), {
        method: 'POST', headers: { Authorization: `Bearer ${credencial.token}` }, cache: 'no-store', signal: AbortSignal.timeout(10000),
      });
    } catch {
      if (intento !== this.solicitud) return;
      this.fallar('No hay conexión con el servicio de voz. Puede continuar por texto.');
      return;
    }
    if (respuesta.status === 401 && this.sesion.credencialVigente(credencial)) this.sesion.invalidarSiVigente(credencial);
    if (intento !== this.solicitud || !this.sesion.credencialVigente(credencial)) {
      if (respuesta.ok) {
        const tardia = await respuesta.json().catch(() => null) as Partial<SesionVoz> | null;
        if (tardia && typeof tardia.id_sesion === 'string' && /^[\w-]+$/.test(tardia.id_sesion))
          void this.eliminar(asistente, tardia.id_sesion, credencial);
      }
      if (intento === this.solicitud) this.fallar('La sesión cambió o caducó. Inicie sesión para volver a usar la voz.');
      return;
    }
    if (!respuesta.ok) {
      this.fallar(respuesta.status === 503 ? 'La conversación por voz no está disponible. Puede continuar por texto.' :
        respuesta.status === 429 ? 'Se alcanzó el límite de uso de voz. Puede continuar por texto.' :
        respuesta.status === 401 ? 'Su sesión caducó. Inicie sesión para usar la voz.' :
        'No se pudo iniciar la conversación. Puede continuar por texto.');
      return;
    }
    const datos = await respuesta.json().catch(() => null) as SesionVoz | null;
    if (intento !== this.solicitud || !this.sesion.credencialVigente(credencial)) {
      if (datos && typeof datos.id_sesion === 'string' && /^[\w-]+$/.test(datos.id_sesion)) void this.eliminar(asistente, datos.id_sesion, credencial);
      return;
    }
    const ruta = `/api/asistentes/${asistente}/voz/sesiones/${datos?.id_sesion}/conexion`;
    const vigencia = Date.parse(datos?.vigente_hasta ?? '');
    if (!datos || datos.asistente !== asistente || !/^[\w-]+$/.test(datos.id_sesion) ||
        datos.cliente?.ruta !== ruta || typeof datos.cliente.ticket !== 'string' || !datos.cliente.ticket ||
        !Number.isFinite(vigencia) || vigencia <= Date.now() ||
        !Number.isSafeInteger(datos.limites?.duracion_maxima_ms) || datos.limites.duracion_maxima_ms <= 0) {
      if (datos && typeof datos.id_sesion === 'string' && /^[\w-]+$/.test(datos.id_sesion)) void this.eliminar(asistente, datos.id_sesion, credencial);
      this.fallar('La respuesta del servicio de voz no es válida. Puede continuar por texto.');
      return;
    }
    this.sesionVoz = datos;
    const fin = Math.min(vigencia, Date.now() + datos.limites.duracion_maxima_ms);
    this.segundosRestantes.set(Math.max(0, Math.ceil((fin - Date.now()) / 1000)));
    this.reloj = setInterval(() => {
      if (!this.sesion.credencialVigente(credencial)) {
        void this.finalizar('La sesión cambió o caducó. Puede continuar por texto.');
        return;
      }
      this.segundosRestantes.set(Math.max(0, Math.ceil((fin - Date.now()) / 1000)));
      if (Date.now() >= fin) void this.finalizar('Terminó el tiempo de conversación. Puede continuar por texto.');
    }, 250);
    try {
      const urlApi = new URL(apiUrl(`/asistentes/${asistente}/voz/sesiones/${datos.id_sesion}/conexion`), location.origin);
      urlApi.protocol = urlApi.protocol === 'https:' ? 'wss:' : 'ws:';
      const conexion = new WebSocket(urlApi.href, [`ticket.${datos.cliente.ticket}`]);
      this.conexion = conexion;
      conexion.onopen = () => {
        if (this.conexion !== conexion) return;
        this.esperaLista = setTimeout(() => {
          if (this.conexion === conexion && !this.listaRecibida)
            this.fallar('El servicio de voz no confirmó que la sesión esté lista en 10 segundos. Puede continuar por texto.');
        }, 10000);
        void this.activarMicrofono(conexion);
      };
      conexion.onmessage = (evento) => { if (this.conexion === conexion) this.recibir(evento.data); };
      conexion.onerror = () => { if (this.conexion === conexion) this.aviso.set('Hay un problema con la conexión de voz. Puede continuar por texto.'); };
      conexion.onclose = () => { if (this.conexion === conexion) this.fallar('Se cerró la conexión de voz. Puede continuar por texto.'); };
    } catch {
      this.fallar('No se pudo conectar al servicio de voz. Puede continuar por texto.');
    }
  }

  private async activarMicrofono(conexion: WebSocket): Promise<void> {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('sin_microfono');
      const flujo = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (this.conexion !== conexion) { flujo.getTracks().forEach((pista) => pista.stop()); return; }
      this.flujo = flujo;
      const contexto = new AudioContext({ sampleRate: 24000 });
      this.contexto = contexto;
      await contexto.resume();
      if (this.conexion !== conexion) return;
      this.entrada = contexto.createMediaStreamSource(flujo);
      this.silencio = contexto.createGain();
      this.silencio.gain.value = 0;
      let procesador: AudioNode | null = null;
      if (contexto.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        const url = URL.createObjectURL(new Blob([procesadorPcm], { type: 'text/javascript' }));
        try {
          await contexto.audioWorklet.addModule(url);
          if (this.conexion !== conexion) return;
          const nodo = new AudioWorkletNode(contexto, 'pcm24');
          nodo.port.onmessage = (evento: MessageEvent<Float32Array>) => this.agregarMuestras(evento.data, contexto.sampleRate);
          procesador = nodo;
          this.modoCaptura.set('worklet');
        } catch {
          if (this.conexion !== conexion) return;
        } finally { URL.revokeObjectURL(url); }
      }
      if (!procesador) {
        const nodo = contexto.createScriptProcessor(4096, 1, 1);
        nodo.onaudioprocess = (evento) => this.agregarMuestras(evento.inputBuffer.getChannelData(0), contexto.sampleRate);
        procesador = nodo;
        this.modoCaptura.set('hilo principal');
      }
      this.procesador = procesador;
      this.entrada.connect(procesador);
      procesador.connect(this.silencio);
      this.silencio.connect(contexto.destination);
      if (this.conexion === conexion && this.listaRecibida) this.estado.set('escuchando');
    } catch (error) {
      if (this.conexion !== conexion) return;
      const nombre = error instanceof Error ? error.name : '';
      this.fallar(nombre === 'NotAllowedError' || nombre === 'SecurityError' ?
        'No se concedió el permiso del micrófono. No se grabó audio. Puede continuar por texto.' :
        'No se pudo activar el micrófono. Puede continuar por texto.');
    }
  }

  private agregarMuestras(entrada: Float32Array, frecuencia: number): void {
    if (!this.listaRecibida || !this.conexion || this.conexion.readyState !== WebSocket.OPEN || !this.flujo || !Number.isFinite(frecuencia) || frecuencia <= 0) return;
    const paso = frecuencia / 24000;
    for (let i = this.fase; i < entrada.length; i += paso) {
      this.muestras.push(Math.max(-1, Math.min(1, entrada[Math.floor(i)])));
      this.fase = i + paso - entrada.length;
    }
    while (this.muestras.length >= this.fragmento) {
      const bloque = this.muestras.splice(0, this.fragmento);
      const bytes = new Uint8Array(this.fragmento * 2);
      const vista = new DataView(bytes.buffer);
      bloque.forEach((muestra, i) => vista.setInt16(i * 2, muestra < 0 ? muestra * 32768 : muestra * 32767, true));
      let binario = '';
      for (const byte of bytes) binario += String.fromCharCode(byte);
      try { this.conexion.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: btoa(binario) })); }
      catch { this.fallar('Se perdió la conexión de voz. Puede continuar por texto.'); return; }
    }
  }

  private recibir(texto: unknown): void {
    if (typeof texto !== 'string') return;
    let evento: Record<string, unknown>;
    try { evento = JSON.parse(texto) as Record<string, unknown>; } catch { return; }
    switch (evento['type']) {
      case 'backend.estado':
        if (evento['estado'] === 'lista' && !this.listaRecibida) {
          this.listaRecibida = true;
          if (this.esperaLista) clearTimeout(this.esperaLista);
          this.esperaLista = null;
          this.muestras = [];
          this.fase = 0;
          this.aviso.set('');
          if (this.procesador) this.estado.set('escuchando');
        } else if (evento['estado'] === 'cerrada') void this.finalizar(
          evento['motivo'] === 'duracion' ? 'Terminó el tiempo de conversación. Puede continuar por texto.' :
          evento['motivo'] === 'presupuesto' ? 'Se alcanzó el límite de uso. Puede continuar por texto.' :
          evento['motivo'] === 'proveedor' ? 'El proveedor de voz no está disponible. Puede continuar por texto.' :
          evento['motivo'] === 'conexion' ? 'Se perdió la conexión de voz. Puede continuar por texto.' :
          'Terminó la conversación de voz. Puede continuar por texto.');
        break;
      case 'backend.error':
        if (evento['codigo'] !== 'sesion_no_lista' && evento['codigo'] !== 'mensaje_no_permitido')
          this.aviso.set('El servicio de voz presentó un error. Puede continuar por texto.');
        break;
      case 'backend.rechazo':
        this.detenerAudio();
        if ((evento['motivo'] === 'fuera_de_dominio' || evento['motivo'] === 'sin_contexto') && typeof evento['texto'] === 'string')
          this.mensajes.update((actual) => [...actual, { origen: 'sistema', texto: evento['texto'] as string }]);
        if (this.listaRecibida) this.estado.set('escuchando');
        break;
      case 'input_audio_buffer.speech_started':
        this.detenerAudio();
        if (this.listaRecibida) this.estado.set('escuchando');
        break;
      case 'input_audio_buffer.speech_stopped': if (this.listaRecibida) this.estado.set('procesando'); break;
      case 'response.output_audio.delta':
        if (typeof evento['delta'] === 'string') this.reproducir(evento['delta']);
        break;
      case 'response.output_audio_transcript.delta':
        if (typeof evento['delta'] === 'string') this.transcripcion.update((actual) => actual + evento['delta']);
        break;
      case 'response.output_audio_transcript.done':
        if (typeof evento['transcript'] === 'string') this.transcripcion.set(evento['transcript']);
        if (this.transcripcion().trim()) this.mensajes.update((actual) => [...actual, { origen: 'asistente_ia', texto: this.transcripcion() }]);
        this.transcripcion.set('');
        break;
      case 'response.cancelled':
      case 'response.done':
        if (evento['type'] === 'response.cancelled') this.detenerAudio();
        if (!this.cola.length && this.listaRecibida) this.estado.set('escuchando');
        break;
    }
  }

  private reproducir(delta: string): void {
    if (!this.contexto) return;
    try {
      const binario = atob(delta);
      if (!binario.length || binario.length % 2) return;
      const audio = this.contexto.createBuffer(1, binario.length / 2, 24000);
      const datos = audio.getChannelData(0);
      const vista = new DataView(new ArrayBuffer(binario.length));
      for (let i = 0; i < binario.length; i++) vista.setUint8(i, binario.charCodeAt(i));
      for (let i = 0; i < datos.length; i++) datos[i] = vista.getInt16(i * 2, true) / 32768;
      const fuente = this.contexto.createBufferSource();
      fuente.buffer = audio;
      fuente.connect(this.contexto.destination);
      fuente.start(Math.max(this.contexto.currentTime, this.siguienteAudio));
      this.siguienteAudio = Math.max(this.contexto.currentTime, this.siguienteAudio) + audio.duration;
      this.cola.push(fuente);
      this.fuente = fuente;
      fuente.onended = () => {
        const indice = this.cola.indexOf(fuente);
        if (indice >= 0) this.cola.splice(indice, 1);
        if (!this.cola.length && this.estado() === 'reproduciendo') this.estado.set('escuchando');
      };
      this.estado.set('reproduciendo');
    } catch { this.fallar('No se pudo reproducir el audio. Puede continuar por texto.'); }
  }

  interrumpir(): void {
    if (!this.listaRecibida || !this.conexion || this.conexion.readyState !== WebSocket.OPEN) return;
    this.detenerAudio();
    this.transcripcion.set('');
    try { this.conexion.send(JSON.stringify({ type: 'response.cancel' })); }
    catch { this.fallar('Se perdió la conexión de voz. Puede continuar por texto.'); return; }
    this.estado.set('escuchando');
  }

  private detenerAudio(): void {
    for (const fuente of this.cola.splice(0)) {
      fuente.onended = null;
      try { fuente.stop(); } catch { }
      fuente.disconnect();
    }
    this.fuente = null;
    this.siguienteAudio = 0;
    this.transcripcion.set('');
  }

  async finalizar(aviso = ''): Promise<void> {
    ++this.solicitud;
    if (this.limpiando) return;
    this.limpiando = true;
    const conexion = this.conexion;
    this.conexion = null;
    if (conexion) {
      conexion.onopen = conexion.onmessage = conexion.onerror = conexion.onclose = null;
      try { if (conexion.readyState === WebSocket.OPEN) conexion.send(JSON.stringify({ type: 'cliente.finalizar' })); }
      catch { }
      try { conexion.close(); } catch { }
    }
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
    if (this.esperaLista) clearTimeout(this.esperaLista);
    this.esperaLista = null;
    this.listaRecibida = false;
    this.detenerAudio();
    this.entrada?.disconnect();
    this.procesador?.disconnect();
    this.silencio?.disconnect();
    this.entrada = null;
    this.procesador = null;
    this.silencio = null;
    this.flujo?.getTracks().forEach((pista) => pista.stop());
    this.flujo = null;
    const contexto = this.contexto;
    this.contexto = null;
    if (contexto) void contexto.close().catch(() => undefined);
    const datos = this.sesionVoz;
    const credencial = this.credencial;
    this.sesionVoz = null;
    this.credencial = null;
    this.muestras = [];
    this.fase = 0;
    this.segundosRestantes.set(0);
    this.modoCaptura.set(null);
    this.transcripcion.set('');
    this.mensajes.set([]);
    this.asistente.set(null);
    this.aviso.set(aviso);
    this.estado.set('finalizada');
    this.limpiando = false;
    if (datos && credencial) await this.eliminar(datos.asistente, datos.id_sesion, credencial);
  }

  limpiar(): void {
    void this.finalizar();
    this.aviso.set('');
    this.estado.set('microfono desactivado');
  }

  private fallar(aviso: string): void {
    void this.finalizar(aviso);
    this.estado.set('error');
  }

  private async eliminar(asistente: AsistenteId, id: string, credencial: CredencialSesion): Promise<void> {
    try {
      await fetch(apiUrl(`/asistentes/${asistente}/voz/sesiones/${id}`), {
        method: 'DELETE', headers: { Authorization: `Bearer ${credencial.token}` }, cache: 'no-store', signal: AbortSignal.timeout(8000),
      });
    } catch { }
  }
}
