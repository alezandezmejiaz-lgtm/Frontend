import { Injectable } from '@angular/core';
import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { apiUrl } from './api-base';

export type AvisoCatalogo = 'catalogo' | 'negocio' | 'sondeo';

@Injectable({ providedIn: 'root' })
export class EventosCatalogoService {
  private readonly suscriptores = new Set<(aviso: AvisoCatalogo) => void>();
  private readonly activos = new Set<(aviso: AvisoCatalogo) => void>();
  private flujo: EventSource | null = null;
  private listenerApp: PluginListenerHandle | null = null;
  private appActiva = true;
  private iniciado = false;
  private generacionListener = 0;
  private estabaDisponible = false;
  private fallos = 0;
  private sondeo: ReturnType<typeof setInterval> | null = null;
  private reintento: ReturnType<typeof setTimeout> | null = null;
  private rebote: ReturnType<typeof setTimeout> | null = null;
  private readonly pendientes = new Set<'catalogo' | 'negocio'>();

  suscribir(recibir: (aviso: AvisoCatalogo) => void): () => void {
    this.suscriptores.add(recibir);
    if (!this.iniciado) {
      this.iniciado = true;
      const generacion = ++this.generacionListener;
      document.addEventListener('visibilitychange', this.cambioVisibilidad);
      void App.addListener('appStateChange', ({ isActive }) => {
        if (generacion !== this.generacionListener) return;
        this.appActiva = isActive;
        this.actualizar();
      }).then((listener) => {
        if (this.iniciado && generacion === this.generacionListener) this.listenerApp = listener;
        else void listener.remove();
      }).catch(() => undefined);
    }
    this.actualizar();
    return () => {
      this.suscriptores.delete(recibir);
      this.activos.delete(recibir);
      if (this.suscriptores.size) {
        this.actualizar();
        return;
      }
      this.detener();
      this.estabaDisponible = false;
      document.removeEventListener('visibilitychange', this.cambioVisibilidad);
      this.generacionListener++;
      void this.listenerApp?.remove();
      this.listenerApp = null;
      this.iniciado = false;
    };
  }

  activar(recibir: (aviso: AvisoCatalogo) => void, activa: boolean): void {
    if (activa && this.suscriptores.has(recibir)) this.activos.add(recibir);
    else this.activos.delete(recibir);
    this.actualizar();
  }

  private readonly cambioVisibilidad = () => this.actualizar();

  private disponible(): boolean {
    return this.activos.size > 0 && this.appActiva && document.visibilityState !== 'hidden';
  }

  private actualizar(): void {
    const disponible = this.disponible();
    const alVolver = disponible && !this.estabaDisponible;
    this.estabaDisponible = disponible;
    if (!disponible) {
      this.detener();
      return;
    }
    if (alVolver) {
      this.encolar('catalogo');
      this.encolar('negocio');
    }
    if (!this.flujo && !this.reintento) this.conectar();
    if (!this.flujo && !this.sondeo) this.iniciarSondeo();
  }

  private emitir(aviso: AvisoCatalogo): void {
    if (this.disponible()) for (const recibir of this.activos) recibir(aviso);
  }

  private encolar(recurso: 'catalogo' | 'negocio'): void {
    this.pendientes.add(recurso);
    if (this.rebote) clearTimeout(this.rebote);
    this.rebote = setTimeout(() => {
      this.rebote = null;
      for (const pendiente of this.pendientes) this.emitir(pendiente);
      this.pendientes.clear();
    }, 250);
  }

  private conectar(): void {
    if (!this.disponible()) return;
    if (typeof EventSource === 'undefined') {
      this.iniciarSondeo();
      return;
    }
    try {
      const flujo = new EventSource(apiUrl('/catalogo/eventos'));
      this.flujo = flujo;
      flujo.onopen = () => {
        if (this.flujo !== flujo || !this.disponible()) return;
        this.fallos = 0;
        this.pararSondeo();
        this.encolar('catalogo');
        this.encolar('negocio');
      };
      flujo.addEventListener('cambio', (evento) => {
        if (this.flujo !== flujo || !this.disponible()) return;
        try {
          const mensaje: unknown = JSON.parse((evento as MessageEvent).data);
          if (mensaje && typeof mensaje === 'object' && 'recurso' in mensaje && 'v' in mensaje &&
              (mensaje.recurso === 'catalogo' || mensaje.recurso === 'negocio') &&
              Number.isSafeInteger(mensaje.v) && (mensaje.v as number) >= 0) this.encolar(mensaje.recurso);
        } catch { return; }
      });
      flujo.onerror = () => {
        if (this.flujo !== flujo || !this.disponible()) return;
        if (++this.fallos < 3) return;
        flujo.close();
        this.flujo = null;
        this.iniciarSondeo();
        this.reintento = setTimeout(() => {
          this.reintento = null;
          this.conectar();
        }, 5000);
      };
    } catch {
      this.iniciarSondeo();
      this.reintento = setTimeout(() => {
        this.reintento = null;
        this.conectar();
      }, 5000);
    }
  }

  private iniciarSondeo(): void {
    if (!this.disponible() || this.sondeo) return;
    this.sondeo = setInterval(() => this.emitir('sondeo'), 5000);
  }

  private pararSondeo(): void {
    if (this.sondeo) clearInterval(this.sondeo);
    this.sondeo = null;
  }

  private detener(): void {
    this.flujo?.close();
    this.flujo = null;
    this.pararSondeo();
    if (this.reintento) clearTimeout(this.reintento);
    this.reintento = null;
    if (this.rebote) clearTimeout(this.rebote);
    this.rebote = null;
    this.pendientes.clear();
    this.fallos = 0;
  }
}
