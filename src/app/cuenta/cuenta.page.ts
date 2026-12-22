import { Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { AccesoError, SesionService, type PerfilCuenta } from '../acceso/sesion.service';

type CampoPerfil = 'nombre_completo' | 'telefono';
type CampoContrasena = 'contrasena_actual' | 'contrasena_nueva' | 'confirmacion';

function textoPermitido(control: AbstractControl): ValidationErrors | null {
  const texto = String(control.value ?? '');
  return texto && (!texto.trim() || /[\p{Cc}]/u.test(texto)) ? { texto: true } : null;
}

@Component({
  selector: 'app-cuenta',
  standalone: true,
  imports: [IonContent, RouterLink, ReactiveFormsModule],
  templateUrl: './cuenta.page.html',
  styleUrls: ['./cuenta.page.scss'],
})
export class CuentaPage implements OnInit, OnDestroy {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  readonly cargando = signal(true);
  readonly procesando = signal(false);
  readonly avisoPerfil = signal<string | null>(null);
  readonly avisoContrasena = signal<string | null>(null);
  readonly avisoCarga = signal<string | null>(null);
  readonly perfil = signal<PerfilCuenta | null>(null);
  readonly perfilEnviado = signal(false);
  readonly contrasenaEnviada = signal(false);

  readonly formularioPerfil = new FormGroup({
    nombre_completo: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(150), textoPermitido] }),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(20), textoPermitido] }),
  });

  readonly formularioContrasena = new FormGroup({
    contrasena_actual: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    contrasena_nueva: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(8), Validators.maxLength(128)] }),
    confirmacion: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  ngOnInit(): void {
    void this.cargar();
  }

  ngOnDestroy(): void {
    this.formularioPerfil.reset();
    this.formularioContrasena.reset();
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
      this.perfil.set(null);
      this.avisoCarga.set(this.mensajeError(error));
      if (error instanceof AccesoError && error.estado === 401 && error.codigo !== 'sesion_reemplazada') await this.router.navigateByUrl('/acceso');
    } finally {
      this.cargando.set(false);
    }
  }

  errorPerfil(campo: CampoPerfil): string | null {
    const control = this.formularioPerfil.controls[campo];
    if (!(control.touched || this.perfilEnviado()) || !control.invalid) return null;
    if (control.hasError('maxlength')) return campo === 'telefono' ? 'El teléfono admite hasta 20 caracteres.' : 'El nombre admite hasta 150 caracteres.';
    return 'Escriba un valor válido, sin caracteres de control.';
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
