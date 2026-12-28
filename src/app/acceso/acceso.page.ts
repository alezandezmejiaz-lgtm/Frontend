import { Component, ElementRef, HostBinding, inject, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { IonContent } from '@ionic/angular';
import { AccesoError, SesionService } from './sesion.service';

type Modo = 'inicio' | 'registro';
type Campo = 'nombre' | 'nacimiento' | 'correo' | 'telefono' | 'contrasena' | 'terminos';
type CampoRecuperacion = 'correo' | 'codigo' | 'contrasena_nueva' | 'confirmar_contrasena';

const validadoresContrasena = [Validators.required, Validators.minLength(8), Validators.maxLength(128)];

let revelacionMostrada = false;

function mayorDeEdad(control: AbstractControl): ValidationErrors | null {
  if (!control.value) return null;
  const fecha = String(control.value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { fecha: true };
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const nacimiento = new Date(anio, mes - 1, dia);
  if (nacimiento.getFullYear() !== anio || nacimiento.getMonth() !== mes - 1 || nacimiento.getDate() !== dia) return { fecha: true };
  const hoy = new Date();
  let edad = hoy.getFullYear() - anio;
  if (hoy.getMonth() + 1 < mes || (hoy.getMonth() + 1 === mes && hoy.getDate() < dia)) edad--;
  return edad < 18 ? { menor: true } : null;
}

@Component({
  selector: 'app-acceso',
  standalone: true,
  imports: [IonContent, ReactiveFormsModule],
  templateUrl: './acceso.page.html',
  styleUrls: ['./acceso.page.scss', './acceso-responsive.scss'],
})
export class AccesoPage implements OnInit, OnDestroy {
  @ViewChild('recuperacion') private recuperacion?: ElementRef<HTMLDialogElement>;
  private readonly router = inject(Router);
  private readonly sesion = inject(SesionService);
  private focoPrevio?: HTMLElement;
  private temporizador?: ReturnType<typeof setTimeout>;
  private temporizadorReenvio?: ReturnType<typeof setInterval>;
  private reenvioHasta = 0;
  @HostBinding('class.acceso-nativo') readonly nativo = Capacitor.isNativePlatform();
  readonly revelacion = signal(false);
  readonly gifFallo = signal(false);
  readonly movimientoReducido = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly modo = signal<Modo>('inicio');
  readonly procesando = signal(false);
  readonly aviso = signal<string | null>(null);
  readonly visible = signal(false);
  readonly enviado = signal(false);
  readonly recuperando = signal(false);
  readonly recuperacionEnviada = signal(false);
  readonly pasoRecuperacion = signal<1 | 2>(1);
  readonly esperaReenvio = signal(0);
  readonly avisoRecuperacion = signal<string | null>(null);
  readonly contrasenaRecuperacionVisible = signal(false);

  readonly formulario = new FormGroup({
    nombre: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(150)] }),
    nacimiento: new FormControl('', { nonNullable: true, validators: [Validators.required, mayorDeEdad] }),
    correo: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email, Validators.maxLength(150)] }),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(20)] }),
    contrasena: new FormControl('', { nonNullable: true, validators: validadoresContrasena }),
    terminos: new FormControl(false, { nonNullable: true, validators: [Validators.requiredTrue] }),
  });

  readonly formularioRecuperacion = new FormGroup({
    correo: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email, Validators.maxLength(150)] }),
    codigo: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(512)] }),
    contrasena_nueva: new FormControl('', { nonNullable: true, validators: validadoresContrasena }),
    confirmar_contrasena: new FormControl('', { nonNullable: true, validators: validadoresContrasena }),
  });

  ngOnInit(): void {
    if (this.sesion.tomarAvisoCambioContrasena()) this.aviso.set('Su contraseña fue actualizada. Inicie sesión con la nueva.');
    if (!revelacionMostrada) {
      revelacionMostrada = true;
      this.revelacion.set(true);
      this.temporizador = setTimeout(() => this.revelacion.set(false), 3000);
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.temporizador);
    clearInterval(this.temporizadorReenvio);
    this.formulario.reset();
    this.formularioRecuperacion.reset();
  }

  cambiarModo(modo: Modo): void {
    if (this.procesando()) return;
    this.modo.set(modo);
    this.aviso.set(null);
    this.enviado.set(false);
    this.visible.set(false);
    this.formulario.reset();
  }

  error(campo: Campo): string | null {
    if (this.modo() === 'inicio' && !['correo', 'contrasena'].includes(campo)) return null;
    const control = this.formulario.controls[campo];
    if (!(control.touched || this.enviado()) || !control.invalid) return null;
    if (control.hasError('required') || control.hasError('requiredTrue')) return campo === 'terminos' ? 'Debes aceptar los términos y condiciones.' : 'Este campo es obligatorio.';
    if (control.hasError('menor')) return 'Debes tener al menos 18 años para registrarte.';
    if (control.hasError('fecha')) return 'Introduce una fecha válida.';
    if (control.hasError('email')) return 'Revisa el formato del correo.';
    if (control.hasError('minlength')) return 'La contraseña debe tener al menos 8 caracteres.';
    if (control.hasError('maxlength')) return `Máximo ${campo === 'telefono' ? 20 : campo === 'contrasena' ? 128 : 150} caracteres.`;
    return null;
  }

  async enviar(): Promise<void> {
    if (this.procesando()) return;
    this.aviso.set(null);
    this.enviado.set(true);
    const campos: Campo[] = this.modo() === 'registro'
      ? ['nombre', 'nacimiento', 'correo', 'telefono', 'contrasena', 'terminos']
      : ['correo', 'contrasena'];
    for (const campo of campos) this.formulario.controls[campo].markAsTouched();
    if (campos.some((campo) => this.formulario.controls[campo].invalid)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.limpiarContrasena();
      this.aviso.set('No se puede conectar');
      return;
    }
    const modoActual = this.modo();
    this.procesando.set(true);
    const { nombre, nacimiento, correo, telefono, contrasena } = this.formulario.getRawValue();
    try {
      if (modoActual === 'registro') {
        await this.sesion.registrar({ nombre_completo: nombre.trim(), correo: correo.trim(), telefono: telefono.trim(), contrasena, fecha_nacimiento: nacimiento, acepta_terminos: true });
        this.cambiarModoTrasRegistro();
      } else {
        await this.sesion.iniciar(correo.trim(), contrasena);
        await this.router.navigateByUrl('/tienda');
      }
    } catch (error) {
      this.aviso.set(this.mensajeError(error));
    } finally {
      this.procesando.set(false);
      this.limpiarContrasena();
    }
  }

  private cambiarModoTrasRegistro(): void {
    this.modo.set('inicio');
    this.formulario.reset();
    this.aviso.set('Cuenta creada. Ya puedes iniciar sesión.');
  }

  private mensajeError(error: unknown): string {
    if (!(error instanceof AccesoError)) return 'El servicio no está disponible.';
    if (error.estado === 0) return 'No se puede conectar';
    // Mensaje genérico; el HTTP 409 del Backend sigue observable: persiste riesgo residual de enumeración de cuentas, que debe controlarse en el Backend con limitadores.
    if (error.estado === 409) return 'No se pudo completar el registro con esos datos. Revise la información o inicie sesión si ya tiene una cuenta.';
    if (error.codigo === 'edad_no_permitida') return 'Debes tener al menos 18 años para registrarte.';
    if (error.estado === 401) return 'Correo o contraseña no válidos.';
    if (error.estado === 429) return 'Demasiados intentos. Espere unos minutos.';
    if (error.estado === 503) return 'El servicio no está disponible.';
    if (error.codigo === 'contrasena_debil') return 'La contraseña no cumple los requisitos de seguridad.';
    return 'Revisa los datos e inténtalo de nuevo.';
  }

  private limpiarContrasena(): void {
    this.formulario.controls.contrasena.reset();
    this.formulario.markAsUntouched();
    this.enviado.set(false);
    this.visible.set(false);
  }

  reintentar(): void {
    this.aviso.set(null);
    this.enviado.set(false);
  }

  abrirRecuperacion(evento: Event): void {
    if (this.procesando() || this.recuperando()) return;
    this.focoPrevio = evento.currentTarget as HTMLElement;
    this.avisoRecuperacion.set(null);
    this.pasoRecuperacion.set(1);
    this.formularioRecuperacion.controls.correo.setValue(this.formulario.controls.correo.value);
    this.recuperacion?.nativeElement.showModal();
    setTimeout(() => this.recuperacion?.nativeElement.querySelector<HTMLInputElement>('#recuperacion-correo')?.focus());
  }

  cerrarRecuperacion(): void {
    if (this.recuperando()) return;
    this.recuperacion?.nativeElement.close();
  }

  restaurarFoco(): void {
    this.formularioRecuperacion.reset();
    this.recuperacionEnviada.set(false);
    this.pasoRecuperacion.set(1);
    this.avisoRecuperacion.set(null);
    this.contrasenaRecuperacionVisible.set(false);
    this.focoPrevio?.focus();
  }

  cancelarCierreRecuperacion(evento: Event): void {
    if (this.recuperando()) evento.preventDefault();
  }

  errorRecuperacion(campo: CampoRecuperacion): string | null {
    const control = this.formularioRecuperacion.controls[campo];
    if (!(control.touched || this.recuperacionEnviada())) return null;
    if (campo === 'confirmar_contrasena' && control.value && control.value !== this.formularioRecuperacion.controls.contrasena_nueva.value) return 'Las contraseñas no coinciden.';
    if (!control.invalid) return null;
    if (control.hasError('required')) return 'Este campo es obligatorio.';
    if (control.hasError('email')) return 'Revisa el formato del correo.';
    if (campo === 'codigo') return 'Este campo es obligatorio.';
    if (campo === 'contrasena_nueva' || campo === 'confirmar_contrasena') {
      if (control.hasError('minlength')) return 'La contraseña debe tener al menos 8 caracteres.';
      return 'Máximo 128 caracteres.';
    }
    return 'Revisa los datos e inténtalo de nuevo.';
  }

  private actualizarEspera(segundos: number): void {
    this.reenvioHasta = Date.now() + segundos * 1000;
    clearInterval(this.temporizadorReenvio);
    const actualizar = () => {
      const restante = Math.max(0, Math.ceil((this.reenvioHasta - Date.now()) / 1000));
      this.esperaReenvio.set(restante);
      if (!restante) clearInterval(this.temporizadorReenvio);
    };
    actualizar();
    if (this.esperaReenvio()) this.temporizadorReenvio = setInterval(actualizar, 1000);
  }

  async solicitarCodigo(): Promise<void> {
    if (this.recuperando() || this.procesando() || this.esperaReenvio()) return;
    this.avisoRecuperacion.set(null);
    this.formularioRecuperacion.controls.correo.markAsTouched();
    if (this.formularioRecuperacion.controls.correo.invalid) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.avisoRecuperacion.set('No se puede conectar. Compruebe la conexión y vuelva a intentarlo.');
      return;
    }
    this.recuperando.set(true);
    try {
      await this.sesion.solicitarRecuperacion(this.formularioRecuperacion.controls.correo.value.trim());
      this.pasoRecuperacion.set(2);
      this.recuperacionEnviada.set(false);
      this.limpiarSecretosRecuperacion();
      this.actualizarEspera(60);
      this.avisoRecuperacion.set('Si el correo está registrado, recibirá un código en unos minutos. Vigencia: 15 minutos.');
      setTimeout(() => this.recuperacion?.nativeElement.querySelector<HTMLInputElement>('#recuperacion-codigo')?.focus());
    } catch (error) {
      if (error instanceof AccesoError && error.estado === 429) {
        this.actualizarEspera(error.reintentarEnSegundos ?? 60);
        this.avisoRecuperacion.set(`Demasiadas solicitudes. Inténtelo de nuevo en ${this.esperaReenvio()} segundos.`);
      } else if (error instanceof AccesoError && error.estado === 400) {
        this.avisoRecuperacion.set('Revisa el formato del correo.');
      } else {
        this.avisoRecuperacion.set('No se pudo enviar la solicitud. Compruebe la conexión e inténtelo de nuevo.');
      }
    } finally {
      this.recuperando.set(false);
    }
  }

  usarCodigoAdministrador(): void {
    if (this.recuperando()) return;
    this.formularioRecuperacion.controls.correo.markAsTouched();
    if (this.formularioRecuperacion.controls.correo.invalid) return;
    this.pasoRecuperacion.set(2);
    this.avisoRecuperacion.set(null);
    setTimeout(() => this.recuperacion?.nativeElement.querySelector<HTMLInputElement>('#recuperacion-codigo')?.focus());
  }

  volverAlCorreo(): void {
    if (this.recuperando()) return;
    this.limpiarSecretosRecuperacion();
    this.recuperacionEnviada.set(false);
    this.avisoRecuperacion.set(null);
    this.pasoRecuperacion.set(1);
    setTimeout(() => this.recuperacion?.nativeElement.querySelector<HTMLInputElement>('#recuperacion-correo')?.focus());
  }

  private codigoCorto(codigo: string): string | null {
    const sinSeparadores = codigo.replace(/[\s-]/g, '');
    return /^[0-9A-HJKMNP-TV-ZOIL]{8}$/i.test(sinSeparadores) ? sinSeparadores.toUpperCase() : null;
  }

  formatearCodigoRecibido(evento: Event): void {
    if (typeof InputEvent !== 'undefined' && evento instanceof InputEvent && evento.isComposing) return;
    const valor = (evento.target as HTMLInputElement).value;
    const corto = this.codigoCorto(valor);
    if (corto) this.formularioRecuperacion.controls.codigo.setValue(`${corto.slice(0, 4)}-${corto.slice(4)}`);
  }

  async enviarRecuperacion(): Promise<void> {
    if (this.recuperando() || this.procesando()) return;
    this.avisoRecuperacion.set(null);
    this.recuperacionEnviada.set(true);
    if (this.pasoRecuperacion() !== 2) return;
    const campos: CampoRecuperacion[] = ['correo', 'codigo', 'contrasena_nueva', 'confirmar_contrasena'];
    for (const campo of campos) this.formularioRecuperacion.controls[campo].markAsTouched();
    if (campos.some((campo) => this.formularioRecuperacion.controls[campo].invalid) ||
        this.formularioRecuperacion.controls.contrasena_nueva.value !== this.formularioRecuperacion.controls.confirmar_contrasena.value) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.avisoRecuperacion.set('No se puede conectar. Compruebe la conexión y vuelva a intentarlo.');
      this.limpiarSecretosRecuperacion();
      return;
    }
    this.recuperando.set(true);
    const { correo, codigo, contrasena_nueva } = this.formularioRecuperacion.getRawValue();
    try {
      const corto = this.codigoCorto(codigo);
      const codigoEnviado = corto ? corto.replace(/O/g, '0').replace(/[IL]/g, '1') : codigo.trim();
      await this.sesion.restablecer({ correo: correo.trim(), codigo: codigoEnviado, contrasena_nueva });
      this.formulario.reset();
      this.modo.set('inicio');
      this.enviado.set(false);
      this.visible.set(false);
      this.formularioRecuperacion.reset();
      this.recuperacionEnviada.set(false);
      this.recuperacion?.nativeElement.close();
      this.aviso.set('Su contraseña fue actualizada. Iniciando sesión...');
      this.procesando.set(true);
      try {
        await this.sesion.iniciar(correo.trim(), contrasena_nueva);
        const navego = await this.router.navigateByUrl('/tienda');
        if (!navego) throw new Error('navegacion_no_disponible');
      } catch {
        if (this.sesion.tieneSesion) this.sesion.invalidar();
        this.formulario.controls.correo.setValue(correo.trim());
        this.aviso.set('Su contraseña fue actualizada, pero no se pudo iniciar sesión automáticamente. Inicie sesión con la nueva contraseña.');
      } finally {
        this.procesando.set(false);
      }
    } catch (error) {
      this.avisoRecuperacion.set(this.mensajeErrorRecuperacion(error));
    } finally {
      this.recuperando.set(false);
      this.limpiarSecretosRecuperacion();
    }
  }

  private limpiarSecretosRecuperacion(): void {
    this.formularioRecuperacion.controls.codigo.reset();
    this.formularioRecuperacion.controls.contrasena_nueva.reset();
    this.formularioRecuperacion.controls.confirmar_contrasena.reset();
    this.contrasenaRecuperacionVisible.set(false);
  }

  private mensajeErrorRecuperacion(error: unknown): string {
    if (!(error instanceof AccesoError)) return 'El servicio no está disponible.';
    if (error.estado === 0) return 'No se puede conectar. Compruebe la conexión y vuelva a intentarlo.';
    if (error.estado === 429) return 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.';
    if (error.estado === 503) return 'El servicio no está disponible.';
    if (error.estado === 400) return 'Código incorrecto o vencido. Solicite uno nuevo.';
    return 'El servicio no está disponible.';
  }
}
