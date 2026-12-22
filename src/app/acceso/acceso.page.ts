import { Component, ElementRef, HostBinding, inject, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { IonContent } from '@ionic/angular';
import { AccesoError, SesionService } from './sesion.service';

type Modo = 'inicio' | 'registro';
type Campo = 'nombre' | 'nacimiento' | 'correo' | 'telefono' | 'contrasena' | 'terminos';
type CampoRecuperacion = 'correo' | 'codigo' | 'contrasena_nueva';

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
    this.recuperacion?.nativeElement.showModal();
  }

  cerrarRecuperacion(): void {
    if (this.recuperando()) return;
    this.recuperacion?.nativeElement.close();
  }

  restaurarFoco(): void {
    this.formularioRecuperacion.reset();
    this.recuperacionEnviada.set(false);
    this.avisoRecuperacion.set(null);
    this.contrasenaRecuperacionVisible.set(false);
    this.focoPrevio?.focus();
  }

  cancelarCierreRecuperacion(evento: Event): void {
    if (this.recuperando()) evento.preventDefault();
  }

  errorRecuperacion(campo: CampoRecuperacion): string | null {
    const control = this.formularioRecuperacion.controls[campo];
    if (!(control.touched || this.recuperacionEnviada()) || !control.invalid) return null;
    if (campo === 'codigo') return 'El código no es válido o venció. Solicite uno nuevo al Administrador.';
    if (control.hasError('required')) return 'Este campo es obligatorio.';
    if (control.hasError('email')) return 'Revisa el formato del correo.';
    if (campo === 'contrasena_nueva') return 'La contraseña debe tener entre 8 y 128 caracteres.';
    return 'Revisa los datos e inténtalo de nuevo.';
  }

  async enviarRecuperacion(): Promise<void> {
    if (this.recuperando() || this.procesando()) return;
    this.avisoRecuperacion.set(null);
    this.recuperacionEnviada.set(true);
    const campos: CampoRecuperacion[] = ['correo', 'codigo', 'contrasena_nueva'];
    for (const campo of campos) this.formularioRecuperacion.controls[campo].markAsTouched();
    if (campos.some((campo) => this.formularioRecuperacion.controls[campo].invalid)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.avisoRecuperacion.set('No se puede conectar. Compruebe la conexión y vuelva a intentarlo.');
      this.limpiarSecretosRecuperacion();
      return;
    }
    this.recuperando.set(true);
    const { correo, codigo, contrasena_nueva } = this.formularioRecuperacion.getRawValue();
    try {
      await this.sesion.restablecer({ correo: correo.trim(), codigo: codigo.trim(), contrasena_nueva });
      this.formulario.reset();
      this.modo.set('inicio');
      this.enviado.set(false);
      this.visible.set(false);
      this.aviso.set('Su contraseña fue actualizada. Inicie sesión.');
      this.formularioRecuperacion.reset();
      this.recuperacionEnviada.set(false);
      this.recuperacion?.nativeElement.close();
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
    this.contrasenaRecuperacionVisible.set(false);
  }

  private mensajeErrorRecuperacion(error: unknown): string {
    if (!(error instanceof AccesoError)) return 'El servicio no está disponible.';
    if (error.estado === 0) return 'No se puede conectar. Compruebe la conexión y vuelva a intentarlo.';
    if (error.estado === 429) return 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.';
    if (error.estado === 503) return 'El servicio no está disponible.';
    if (error.estado === 400 && error.codigo === 'contrasena_debil') return 'La contraseña debe tener entre 8 y 128 caracteres.';
    if (error.estado === 400 && error.codigo === 'codigo_no_valido') return 'El código no es válido o venció. Solicite uno nuevo al Administrador.';
    return 'No se pudo restablecer el acceso. Revise los datos o solicite un nuevo código al Administrador.';
  }
}
