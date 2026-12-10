import { Component, ElementRef, HostBinding, inject, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { IonContent } from '@ionic/angular';

type Modo = 'inicio' | 'registro';
type Campo = 'nombre' | 'nacimiento' | 'correo' | 'telefono' | 'contrasena' | 'terminos';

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
  private focoPrevio?: HTMLElement;
  private temporizador?: ReturnType<typeof setTimeout>;
  private temporizadorEnvio?: ReturnType<typeof setTimeout>;
  @HostBinding('class.acceso-nativo') readonly nativo = Capacitor.isNativePlatform();
  readonly revelacion = signal(false);
  readonly modo = signal<Modo>('inicio');
  readonly procesando = signal(false);
  readonly aviso = signal<'inicio' | 'registro' | 'desconectado' | null>(null);
  readonly visible = signal(false);
  readonly enviado = signal(false);

  readonly formulario = new FormGroup({
    nombre: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(150)] }),
    nacimiento: new FormControl('', { nonNullable: true, validators: [Validators.required, mayorDeEdad] }),
    correo: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email, Validators.maxLength(150)] }),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(20)] }),
    contrasena: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(8)] }),
    terminos: new FormControl(false, { nonNullable: true, validators: [Validators.requiredTrue] }),
  });

  ngOnInit(): void {
    if (!revelacionMostrada) {
      revelacionMostrada = true;
      this.revelacion.set(true);
      this.temporizador = setTimeout(() => this.revelacion.set(false), 3000);
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.temporizador);
    clearTimeout(this.temporizadorEnvio);
    this.formulario.reset();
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
    if (control.hasError('maxlength')) return `Máximo ${campo === 'telefono' ? 20 : 150} caracteres.`;
    return null;
  }

  enviar(): void {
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
      this.aviso.set('desconectado');
      return;
    }
    const modoActual = this.modo();
    this.procesando.set(true);
    this.temporizadorEnvio = setTimeout(() => {
      this.procesando.set(false);
      this.limpiarContrasena();
      this.aviso.set(modoActual);
    }, 800);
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

  verTienda(): void {
    const destino = this.router.config.some((ruta) => ruta.path === 'tienda') ? '/tienda' : '/home';
    void this.router.navigateByUrl(destino);
  }

  abrirRecuperacion(evento: Event): void {
    this.focoPrevio = evento.currentTarget as HTMLElement;
    this.recuperacion?.nativeElement.showModal();
  }

  cerrarRecuperacion(): void {
    this.recuperacion?.nativeElement.close();
  }

  restaurarFoco(): void {
    this.focoPrevio?.focus();
  }
}
