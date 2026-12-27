import { afterNextRender, Component, ElementRef, inject, Injector, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { AccesoError, SesionService, type PerfilCuenta } from '../acceso/sesion.service';
import {
  DireccionError, DireccionesService, LIMITE_DIRECCIONES, coordenadaValida, fueraDeRangoEcuador, mensajeErrorDireccion,
  type Direccion, type DatosDireccion,
} from './direcciones.service';
import { MapaPuntoComponent, type PuntoMapa } from '../mapa/mapa-punto.component';

type CampoPerfil = 'nombre_completo' | 'telefono';
type CampoContrasena = 'contrasena_actual' | 'contrasena_nueva' | 'confirmacion';
type CampoCorreo = 'correo_nuevo' | 'contrasena';

function textoPermitido(control: AbstractControl): ValidationErrors | null {
  const texto = String(control.value ?? '');
  return texto && (!texto.trim() || /[\p{Cc}]/u.test(texto)) ? { texto: true } : null;
}

@Component({
  selector: 'app-cuenta',
  standalone: true,
  imports: [IonContent, RouterLink, ReactiveFormsModule, MapaPuntoComponent],
  templateUrl: './cuenta.page.html',
  styleUrls: ['./cuenta.page.scss'],
})
export class CuentaPage implements OnInit, OnDestroy {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly direccionesApi = inject(DireccionesService);
  @ViewChild('campoCodigo') private campoCodigo?: ElementRef<HTMLInputElement>;
  private solicitudCorreo: string | null = null;
  private versionCorreo = 0;
  private temporizadorCorreo?: ReturnType<typeof setTimeout>;
  private solicitudUbicacion = 0;
  private solicitudCobertura = 0;
  private temporizadorCobertura?: ReturnType<typeof setTimeout>;
  readonly cargando = signal(true);
  readonly procesando = signal(false);
  readonly avisoPerfil = signal<string | null>(null);
  readonly avisoContrasena = signal<string | null>(null);
  readonly avisoCarga = signal<string | null>(null);
  readonly perfil = signal<PerfilCuenta | null>(null);
  readonly perfilEnviado = signal(false);
  readonly contrasenaEnviada = signal(false);
  readonly pasoCorreo = signal<'cerrado' | 'solicitud' | 'verificacion'>('cerrado');
  readonly procesandoCorreo = signal(false);
  readonly correoEnviado = signal(false);
  readonly codigoEnviado = signal(false);
  readonly avisoCorreo = signal('');
  readonly esperaCorreo = signal(false);
  readonly direcciones = signal<Direccion[]>([]);
  readonly cargandoDirecciones = signal(false);
  readonly guardandoDireccion = signal(false);
  readonly localizando = signal(false);
  readonly avisoDirecciones = signal('');
  readonly avisoUbicacion = signal('');
  readonly avisoCobertura = signal('');
  readonly mapaVisible = signal(false);
  readonly mapaFallido = signal(false);
  readonly idEnEdicion = signal<string | number | null>(null);
  readonly idPorEliminar = signal<string | number | null>(null);
  readonly direccionEnviada = signal(false);

  readonly formularioDireccion = new FormGroup({
    direccion: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(255), textoPermitido] }),
    referencia: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(255), textoPermitido] }),
    latitud: new FormControl('', { nonNullable: true }),
    longitud: new FormControl('', { nonNullable: true }),
    principal: new FormControl(false, { nonNullable: true }),
  });

  readonly formularioPerfil = new FormGroup({
    nombre_completo: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(150), textoPermitido] }),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(20), textoPermitido] }),
  });

  readonly formularioCorreo = new FormGroup({
    correo_nuevo: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email, Validators.maxLength(150)] }),
    contrasena: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  readonly formularioCodigo = new FormGroup({
    codigo: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/^[0-9]{6}$/)] }),
  });

  readonly formularioContrasena = new FormGroup({
    contrasena_actual: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    contrasena_nueva: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(8), Validators.maxLength(128)] }),
    confirmacion: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  ngOnInit(): void {
    void this.cargar();
    void this.cargarDirecciones();
  }

  ngOnDestroy(): void {
    clearTimeout(this.temporizadorCorreo);
    this.descartarSolicitudCorreo();
    this.solicitudUbicacion++;
    this.cancelarCobertura();
    this.formularioPerfil.reset();
    this.formularioContrasena.reset();
    this.formularioDireccion.reset();
  }

  async cargar(): Promise<void> {
    if (this.procesando()) return;
    this.cargando.set(true);
    this.avisoCarga.set(null);
    try {
      const perfil = await this.sesion.consultarCuenta();
      this.perfil.set(perfil);
      this.formularioPerfil.setValue({ nombre_completo: perfil.nombre_completo, telefono: perfil.telefono ?? '' });
    } catch (error) {
      this.descartarSolicitudCorreo();
      this.perfil.set(null);
      this.avisoCarga.set(this.mensajeError(error));
      if (error instanceof AccesoError && error.estado === 401 && error.codigo !== 'sesion_reemplazada') await this.router.navigateByUrl('/acceso');
    } finally {
      this.cargando.set(false);
    }
  }

  async cargarDirecciones(): Promise<void> {
    if (this.guardandoDireccion() || this.cargandoDirecciones()) return;
    this.cargandoDirecciones.set(true);
    this.avisoDirecciones.set('');
    try {
      this.direcciones.set(await this.direccionesApi.listar());
    } catch (error) {
      this.direcciones.set([]);
      this.avisoDirecciones.set(this.mensajeDireccion(error));
      if (error instanceof DireccionError && error.estado === 401) await this.router.navigateByUrl('/acceso');
    } finally {
      this.cargandoDirecciones.set(false);
    }
  }

  editarDireccion(direccion: Direccion): void {
    if (this.guardandoDireccion() || this.localizando()) return;
    this.cancelarCobertura();
    this.mapaVisible.set(direccion.latitud !== null && direccion.longitud !== null);
    this.mapaFallido.set(false);
    this.idEnEdicion.set(direccion.id_direccion);
    this.formularioDireccion.setValue({
      direccion: direccion.direccion, referencia: direccion.referencia ?? '', latitud: direccion.latitud ?? '',
      longitud: direccion.longitud ?? '', principal: direccion.principal,
    });
    this.avisoUbicacion.set('');
    this.avisoCobertura.set('');
    this.direccionEnviada.set(false);
  }

  nuevaDireccion(): void {
    if (this.guardandoDireccion() || this.localizando()) return;
    this.cancelarCobertura();
    this.mapaVisible.set(false);
    this.mapaFallido.set(false);
    this.idEnEdicion.set(null);
    this.formularioDireccion.reset();
    this.avisoUbicacion.set('');
    this.avisoCobertura.set('');
    this.direccionEnviada.set(false);
  }

  errorDireccion(campo: 'direccion' | 'referencia' | 'latitud' | 'longitud'): string | null {
    const control = this.formularioDireccion.controls[campo];
    if (!this.direccionEnviada() && !control.touched) return null;
    if ((campo === 'latitud' || campo === 'longitud') &&
        (Boolean(this.formularioDireccion.controls.latitud.value) !== Boolean(this.formularioDireccion.controls.longitud.value) ||
         (control.value !== '' && !coordenadaValida(control.value, campo === 'latitud' ? 90 : 180)))) {
      return 'Indique latitud y longitud juntas, con hasta 8 decimales y dentro de sus límites.';
    }
    if (control.invalid) return 'Escriba un texto válido de hasta 255 caracteres.';
    return null;
  }

  mostrarMapa(): void {
    if (this.guardandoDireccion() || this.localizando()) return;
    this.mapaFallido.set(false);
    this.mapaVisible.set(true);
  }

  mapaNoDisponible(mensaje: string): void {
    this.mapaFallido.set(true);
    this.avisoUbicacion.set(mensaje);
    this.avisoCobertura.set('El mapa no permite verificar visualmente la ubicación. Puede escribir coordenadas; el Backend decidirá si admite domicilio.');
  }

  marcarPunto(punto: PuntoMapa): void {
    if (this.guardandoDireccion()) return;
    this.formularioDireccion.patchValue(punto);
    this.formularioDireccion.controls.latitud.markAsTouched();
    this.formularioDireccion.controls.longitud.markAsTouched();
    this.avisoUbicacion.set(`Punto elegido: latitud ${punto.latitud}, longitud ${punto.longitud}.`);
    this.programarCobertura();
  }

  coordenadasManuales(): void {
    this.programarCobertura();
  }

  private cancelarCobertura(): number {
    if (this.temporizadorCobertura) clearTimeout(this.temporizadorCobertura);
    this.temporizadorCobertura = undefined;
    return ++this.solicitudCobertura;
  }

  private programarCobertura(): void {
    const solicitud = this.cancelarCobertura();
    const latitud = this.formularioDireccion.controls.latitud.value;
    const longitud = this.formularioDireccion.controls.longitud.value;
    if (!coordenadaValida(latitud, 90) || !coordenadaValida(longitud, 180)) {
      this.avisoCobertura.set(latitud || longitud ? 'Indique latitud y longitud válidas para consultar la cobertura.' : '');
      return;
    }
    this.avisoCobertura.set('Comprobando la cobertura de domicilio…');
    this.temporizadorCobertura = setTimeout(async () => {
      this.temporizadorCobertura = undefined;
      try {
        const dentro = await this.direccionesApi.cobertura(latitud, longitud);
        if (solicitud !== this.solicitudCobertura) return;
        this.avisoCobertura.set(dentro
          ? 'El punto está dentro de la cobertura informativa de Junín. El Backend volverá a comprobarlo al pedir domicilio.'
          : 'El punto está fuera de la cobertura de domicilio. Puede guardar la dirección, pero no sirve para pedir domicilio.');
      } catch (error) {
        if (solicitud !== this.solicitudCobertura) return;
        this.avisoCobertura.set(error instanceof DireccionError && error.codigo === 'sesion_reemplazada'
          ? 'La sesión cambió. Vuelva a consultar la cobertura.'
          : 'No se pudo verificar la cobertura. Puede guardar la dirección; el Backend decidirá si admite domicilio.');
        if (error instanceof DireccionError && error.estado === 401) await this.router.navigateByUrl('/acceso');
      }
    }, 350);
  }

  usarMiUbicacion(): void {
    if (this.guardandoDireccion() || this.localizando()) return;
    this.avisoUbicacion.set('');
    this.avisoCobertura.set('');
    if (!navigator.geolocation) {
      this.avisoUbicacion.set('La ubicación no está disponible. Puede escribir las coordenadas manualmente o guardar la dirección sin ubicación.');
      return;
    }
    this.localizando.set(true);
    const solicitud = ++this.solicitudUbicacion;
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (solicitud !== this.solicitudUbicacion) return;
          this.localizando.set(false);
          if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) {
            this.avisoUbicacion.set('No se obtuvo una ubicación válida. Escriba las coordenadas manualmente.');
            return;
          }
          this.formularioDireccion.patchValue({ latitud: coords.latitude.toFixed(8), longitud: coords.longitude.toFixed(8) });
          this.avisoUbicacion.set('Ubicación obtenida. Compruebe el punto antes de guardar.');
          this.programarCobertura();
        },
        (error) => {
          if (solicitud !== this.solicitudUbicacion) return;
          this.localizando.set(false);
          this.avisoUbicacion.set(error.code === 1
            ? 'Permiso de ubicación denegado. Puede escribir las coordenadas manualmente o guardar sin ubicación.'
            : 'No se pudo obtener la ubicación. Puede escribir las coordenadas manualmente o guardar sin ubicación.');
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      );
    } catch {
      this.localizando.set(false);
      this.avisoUbicacion.set('No se pudo solicitar la ubicación. Puede escribir las coordenadas manualmente o guardar sin ubicación.');
    }
  }

  async guardarDireccion(): Promise<void> {
    if (this.guardandoDireccion() || this.cargandoDirecciones() || this.localizando()) return;
    if (this.limiteAlcanzado()) {
      this.avisoDirecciones.set(mensajeErrorDireccion(new DireccionError(409, 'limite_direcciones')));
      return;
    }
    this.cancelarCobertura();
    this.direccionEnviada.set(true);
    this.formularioDireccion.markAllAsTouched();
    this.avisoDirecciones.set('');
    this.avisoCobertura.set('');
    if (this.formularioDireccion.invalid || ['direccion', 'latitud', 'longitud'].some((campo) =>
      this.errorDireccion(campo as 'direccion' | 'latitud' | 'longitud'))) return;
    const valores = this.formularioDireccion.getRawValue();
    const datos: DatosDireccion = {
      direccion: valores.direccion.trim(), referencia: valores.referencia.trim() || null,
      latitud: valores.latitud || null, longitud: valores.longitud || null, principal: valores.principal,
    };
    this.guardandoDireccion.set(true);
    try {
      if (datos.latitud !== null && datos.longitud !== null) {
        try {
          const dentro = await this.direccionesApi.cobertura(datos.latitud, datos.longitud);
          this.avisoCobertura.set(dentro
            ? 'El punto está dentro de la cobertura informativa de Junín. El Backend verificará de nuevo al pedir domicilio.'
            : 'El punto está fuera de la cobertura de domicilio de Junín. Puede guardar esta dirección, pero no sirve para pedir domicilio.');
        } catch (error) {
          if (error instanceof DireccionError && (error.estado === 401 || error.codigo === 'sesion_reemplazada')) throw error;
          this.avisoCobertura.set('No se pudo consultar la cobertura. Puede guardar la dirección; el Backend comprobará la cobertura al pedir domicilio.');
        }
      } else this.avisoCobertura.set('Dirección sin ubicación. Puede guardarla, pero para pedir domicilio debe añadir un punto.');
      await this.direccionesApi.guardar(datos, this.idEnEdicion() ?? undefined);
      this.idEnEdicion.set(null);
      this.formularioDireccion.reset();
      this.direccionEnviada.set(false);
      this.avisoDirecciones.set('Dirección guardada.');
      this.direcciones.set(await this.direccionesApi.listar());
    } catch (error) {
      this.avisoDirecciones.set(this.mensajeDireccion(error));
      if (error instanceof DireccionError && error.estado === 401) await this.router.navigateByUrl('/acceso');
    } finally {
      this.guardandoDireccion.set(false);
    }
  }

  async marcarPrincipal(direccion: Direccion): Promise<void> {
    if (this.guardandoDireccion()) return;
    this.guardandoDireccion.set(true);
    try {
      await this.direccionesApi.marcarPrincipal(direccion.id_direccion);
      this.direcciones.set(await this.direccionesApi.listar());
      this.avisoDirecciones.set('Dirección principal actualizada.');
    } catch (error) {
      this.avisoDirecciones.set(this.mensajeDireccion(error));
      if (error instanceof DireccionError && error.estado === 401) await this.router.navigateByUrl('/acceso');
    } finally { this.guardandoDireccion.set(false); }
  }

  async eliminarDireccion(): Promise<void> {
    const id = this.idPorEliminar();
    if (id === null || this.guardandoDireccion()) return;
    this.guardandoDireccion.set(true);
    try {
      await this.direccionesApi.eliminar(id);
      this.idPorEliminar.set(null);
      if (this.idEnEdicion() === id) {
        this.cancelarCobertura();
        this.idEnEdicion.set(null);
        this.formularioDireccion.reset();
        this.direccionEnviada.set(false);
      }
      this.direcciones.set(await this.direccionesApi.listar());
      this.avisoDirecciones.set('Dirección eliminada.');
    } catch (error) {
      this.avisoDirecciones.set(this.mensajeDireccion(error));
      if (error instanceof DireccionError && error.estado === 401) await this.router.navigateByUrl('/acceso');
    } finally { this.guardandoDireccion.set(false); }
  }

  private mensajeDireccion(error: unknown): string {
    return mensajeErrorDireccion(error);
  }

  readonly limiteDirecciones = LIMITE_DIRECCIONES;

  limiteAlcanzado(): boolean {
    return this.idEnEdicion() === null && this.direcciones().length >= LIMITE_DIRECCIONES;
  }

  avisoRangoEcuador(): string {
    const { latitud, longitud } = this.formularioDireccion.controls;
    return fueraDeRangoEcuador(latitud.value, longitud.value)
      ? 'Estas coordenadas parecen estar fuera de Ecuador. Compruébelas; esta ayuda no bloquea el guardado y el Backend decide la cobertura.'
      : '';
  }

  errorPerfil(campo: CampoPerfil): string | null {
    const control = this.formularioPerfil.controls[campo];
    if (!(control.touched || this.perfilEnviado()) || !control.invalid) return null;
    if (control.hasError('maxlength')) return campo === 'telefono' ? 'El teléfono admite hasta 20 caracteres.' : 'El nombre admite hasta 150 caracteres.';
    return 'Escriba un valor válido, sin caracteres de control.';
  }

  abrirCambioCorreo(): void {
    if (this.procesandoCorreo() || this.procesando() || !this.perfil()) return;
    this.descartarSolicitudCorreo();
    this.avisoCorreo.set('');
    this.pasoCorreo.set('solicitud');
  }

  cancelarCambioCorreo(): void {
    if (this.procesandoCorreo()) return;
    this.descartarSolicitudCorreo();
    this.avisoCorreo.set('Cambio de correo cancelado.');
  }

  private descartarSolicitudCorreo(): void {
    this.versionCorreo++;
    this.solicitudCorreo = null;
    this.pasoCorreo.set('cerrado');
    this.formularioCorreo.reset();
    this.formularioCodigo.reset();
    this.correoEnviado.set(false);
    this.codigoEnviado.set(false);
  }

  errorCorreo(campo: CampoCorreo | 'codigo'): string | null {
    const control = campo === 'codigo' ? this.formularioCodigo.controls.codigo : this.formularioCorreo.controls[campo];
    if (!(control.touched || (campo === 'codigo' ? this.codigoEnviado() : this.correoEnviado())) || !control.invalid) return null;
    if (control.hasError('required')) return 'Este campo es obligatorio.';
    if (campo === 'codigo') return 'Escriba los 6 dígitos del código.';
    if (campo === 'correo_nuevo') return control.hasError('maxlength') ? 'El correo admite hasta 150 caracteres.' : 'Revise el formato del correo.';
    return 'Revise la contraseña actual.';
  }

  async solicitarCorreo(): Promise<void> {
    if (this.pasoCorreo() !== 'solicitud' || this.procesandoCorreo() || this.procesando() || this.esperaCorreo() || !this.perfil()) return;
    this.avisoCorreo.set('');
    this.correoEnviado.set(true);
    this.formularioCorreo.markAllAsTouched();
    if (this.formularioCorreo.invalid) return;
    const { correo_nuevo, contrasena } = this.formularioCorreo.getRawValue();
    if (correo_nuevo.trim().toLowerCase() === this.perfil()?.correo.toLowerCase()) {
      this.avisoCorreo.set('Escriba un correo diferente del actual.');
      return;
    }
    this.procesandoCorreo.set(true);
    const version = this.versionCorreo;
    try {
      const resultado = await this.sesion.solicitarCambioCorreo({ correo_nuevo: correo_nuevo.trim(), contrasena });
      if (version !== this.versionCorreo) return;
      this.solicitudCorreo = resultado.solicitud;
      this.pasoCorreo.set('verificacion');
      this.avisoCorreo.set('Enviamos un código al correo nuevo. Escríbalo para confirmar el cambio; vence en 15 minutos.');
      afterNextRender(() => this.campoCodigo?.nativeElement.focus(), { injector: this.injector });
    } catch (error) {
      if (version !== this.versionCorreo) return;
      this.avisoCorreo.set(this.mensajeCorreo(error, 'solicitud'));
      if (error instanceof AccesoError && error.estado === 401) {
        this.descartarSolicitudCorreo();
        if (error.codigo !== 'sesion_reemplazada') await this.router.navigateByUrl('/acceso');
      }
    } finally {
      this.formularioCorreo.controls.contrasena.reset();
      this.procesandoCorreo.set(false);
    }
  }

  async verificarCorreo(): Promise<void> {
    if (this.pasoCorreo() !== 'verificacion' || !this.solicitudCorreo || this.procesandoCorreo() || this.procesando() || this.esperaCorreo() || !this.perfil()) return;
    this.avisoCorreo.set('');
    this.codigoEnviado.set(true);
    this.formularioCodigo.markAllAsTouched();
    if (this.formularioCodigo.invalid) return;
    this.procesandoCorreo.set(true);
    const version = this.versionCorreo;
    try {
      const correo = await this.sesion.verificarCambioCorreo({ solicitud: this.solicitudCorreo, codigo: this.formularioCodigo.controls.codigo.value });
      if (version !== this.versionCorreo) return;
      this.perfil.update((actual) => actual ? { ...actual, correo } : null);
      this.descartarSolicitudCorreo();
      this.avisoCorreo.set('Correo actualizado correctamente.');
    } catch (error) {
      if (version !== this.versionCorreo) return;
      this.avisoCorreo.set(this.mensajeCorreo(error, 'verificacion'));
      if (error instanceof AccesoError && error.estado === 401) {
        this.descartarSolicitudCorreo();
        if (error.codigo !== 'sesion_reemplazada') await this.router.navigateByUrl('/acceso');
      }
    } finally {
      this.formularioCodigo.reset();
      this.procesandoCorreo.set(false);
    }
  }

  private mensajeCorreo(error: unknown, paso: 'solicitud' | 'verificacion'): string {
    if (!(error instanceof AccesoError)) return 'El servicio de correo no está disponible. Inténtelo más tarde.';
    if (error.estado === 429) {
      if (error.reintentarEnSegundos !== null) {
        this.esperaCorreo.set(true);
        clearTimeout(this.temporizadorCorreo);
        this.temporizadorCorreo = setTimeout(() => this.esperaCorreo.set(false), Math.min(error.reintentarEnSegundos * 1000, 2147483647));
        return `Demasiados intentos. Espere ${error.reintentarEnSegundos} segundos antes de volver a intentarlo.`;
      }
      return 'Demasiados intentos. Espere antes de volver a intentarlo.';
    }
    if (error.codigo === 'sesion_reemplazada') return 'La sesión cambió. Vuelva a consultar su cuenta.';
    if (error.estado === 401) return 'La sesión venció. Inicie sesión de nuevo.';
    if (error.estado === 403 && error.codigo === 'credenciales_invalidas') return 'La contraseña actual es incorrecta.';
    if (error.estado === 409 && error.codigo === 'correo_no_disponible') return 'El correo no está disponible. Use otro correo.';
    if (error.estado === 400) return paso === 'verificacion' ? 'El código es incorrecto o venció. Compruébelo o solicite otro.' : 'Revise el correo nuevo y vuelva a intentarlo.';
    return 'El servicio de correo no está disponible. Inténtelo más tarde.';
  }

  errorContrasena(campo: CampoContrasena): string | null {
    const control = this.formularioContrasena.controls[campo];
    if (!(control.touched || this.contrasenaEnviada())) return null;
    if (control.hasError('required')) return 'Este campo es obligatorio.';
    if (campo === 'contrasena_nueva') {
      if (control.invalid) return 'La nueva contraseña debe tener entre 8 y 128 caracteres.';
      if (control.value === this.formularioContrasena.controls.contrasena_actual.value) return 'La nueva contraseña debe ser distinta de la actual.';
    }
    if (campo === 'confirmacion' && control.value !== this.formularioContrasena.controls.contrasena_nueva.value) return 'Las contraseñas no coinciden.';
    return null;
  }

  async guardarPerfil(): Promise<void> {
    if (this.procesando() || this.cargando() || !this.perfil()) return;
    this.avisoPerfil.set(null);
    this.perfilEnviado.set(true);
    this.formularioPerfil.markAllAsTouched();
    if (this.formularioPerfil.invalid) return;
    const { nombre_completo, telefono } = this.formularioPerfil.getRawValue();
    const anterior = this.perfil();
    const datos: { nombre_completo?: string; telefono?: string } = {};
    if (nombre_completo.trim() && nombre_completo.trim() !== anterior?.nombre_completo) datos.nombre_completo = nombre_completo.trim();
    if (telefono.trim() && telefono.trim() !== anterior?.telefono) datos.telefono = telefono.trim();
    if (!Object.keys(datos).length) {
      this.avisoPerfil.set('Escriba un nombre o teléfono nuevo para guardar.');
      return;
    }
    this.procesando.set(true);
    try {
      const perfil = await this.sesion.actualizarCuenta(datos);
      this.perfil.update((actual) => actual ? { ...actual, ...perfil } : null);
      this.formularioPerfil.setValue({ nombre_completo: perfil.nombre_completo, telefono: perfil.telefono ?? '' });
      this.perfilEnviado.set(false);
      this.avisoPerfil.set('Datos de la cuenta actualizados.');
    } catch (error) {
      this.avisoPerfil.set(this.mensajeError(error));
      if (error instanceof AccesoError && error.estado === 401 && error.codigo !== 'sesion_reemplazada') await this.router.navigateByUrl('/acceso');
    } finally {
      this.procesando.set(false);
    }
  }

  async cambiarContrasena(): Promise<void> {
    if (this.procesando() || this.cargando() || !this.perfil()) return;
    this.avisoContrasena.set(null);
    this.contrasenaEnviada.set(true);
    this.formularioContrasena.markAllAsTouched();
    const { contrasena_actual, contrasena_nueva, confirmacion } = this.formularioContrasena.getRawValue();
    if (this.formularioContrasena.invalid || contrasena_actual === contrasena_nueva || contrasena_nueva !== confirmacion) return;
    this.procesando.set(true);
    try {
      await this.sesion.cambiarContrasena({ contrasena_actual, contrasena_nueva });
      this.sesion.avisarCambioContrasena();
      await this.router.navigateByUrl('/acceso');
    } catch (error) {
      this.avisoContrasena.set(this.mensajeError(error));
      if (error instanceof AccesoError && error.estado === 401 && error.codigo !== 'sesion_reemplazada') await this.router.navigateByUrl('/acceso');
    } finally {
      this.formularioContrasena.reset();
      this.contrasenaEnviada.set(false);
      this.procesando.set(false);
    }
  }

  async cerrarSesion(): Promise<void> {
    if (this.procesando()) return;
    this.procesando.set(true);
    this.formularioContrasena.reset();
    try {
      await this.sesion.cerrar();
      await this.router.navigateByUrl('/acceso');
    } catch {
      this.avisoCarga.set('No se pudo completar el cierre. Compruebe el estado de la sesión.');
    } finally {
      this.procesando.set(false);
    }
  }

  private mensajeError(error: unknown): string {
    if (!(error instanceof AccesoError)) return 'El servicio no está disponible.';
    if (error.codigo === 'sesion_reemplazada') return 'La sesión cambió. Vuelva a consultar su cuenta.';
    if (error.estado === 0) return 'No se puede conectar. Compruebe la conexión e inténtelo de nuevo.';
    if (error.estado === 400 && error.codigo === 'contrasena_debil') return 'La nueva contraseña debe tener entre 8 y 128 caracteres.';
    if (error.estado === 400) return 'Revise los datos ingresados e inténtelo de nuevo.';
    if (error.estado === 401) return 'La sesión venció. Inicie sesión de nuevo.';
    if (error.estado === 403 && error.codigo === 'reautenticacion_invalida') return 'La contraseña actual no es válida.';
    if (error.estado === 409) return 'La cuenta cambió durante la operación. Compruebe su estado antes de repetirla.';
    if (error.estado === 429) return 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.';
    return 'El servicio no está disponible.';
  }
}
