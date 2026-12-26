import { Component, OnDestroy, computed, inject, input, output, signal } from '@angular/core';
import { MapaPuntoComponent, type PuntoMapa } from '../mapa/mapa-punto.component';
import {
  DireccionError, DireccionesService, LIMITE_DIRECCIONES, coordenadaValida, fueraDeRangoEcuador, mensajeErrorDireccion,
  type Direccion,
} from './direcciones.service';

const textoValido = (valor: string, obligatorio: boolean): boolean => {
  const limpio = valor.trim();
  if (!limpio) return !obligatorio && !valor;
  return [...valor].length <= 255 && !/[\p{Cc}]/u.test(valor);
};

@Component({
  selector: 'app-direccion-rapida',
  standalone: true,
  imports: [MapaPuntoComponent],
  template: `
    <section class="direccion-rapida" aria-labelledby="titulo-direccion-rapida">
      <h2 id="titulo-direccion-rapida">Nueva dirección de entrega</h2>
      @if (limiteAlcanzado()) {
        <p role="alert">Alcanzó el límite de {{ limite }} direcciones. Elimine una desde Mi cuenta para agregar otra.</p>
        <button type="button" class="enlace" (click)="cancelada.emit()">Cerrar</button>
      } @else {
        <form (submit)="$event.preventDefault(); guardar()" novalidate>
          <label for="direccion-rapida-texto">Dirección escrita</label>
          <input id="direccion-rapida-texto" type="text" maxlength="255" autocomplete="street-address" [value]="direccion()" [disabled]="guardando()" [attr.aria-invalid]="!!errorDireccion()" (input)="direccion.set($any($event.target).value)" />
          @if (errorDireccion(); as error) { <p role="alert">{{ error }}</p> }
          <label for="direccion-rapida-referencia">Referencia (opcional)</label>
          <input id="direccion-rapida-referencia" type="text" maxlength="255" [value]="referencia()" [disabled]="guardando()" (input)="referencia.set($any($event.target).value)" />
          @if (errorReferencia(); as error) { <p role="alert">{{ error }}</p> }
          <p>Ubique la entrega en el mapa o escriba ambas coordenadas. El Backend validará si la ubicación está dentro del cantón Junín.</p>
          <app-mapa-punto [latitud]="latitud()" [longitud]="longitud()" (puntoSeleccionado)="marcarPunto($event)" (fallo)="mapaNoDisponible($event)" />
          @if (avisoMapa()) { <p role="status">{{ avisoMapa() }}</p> }
          <label for="direccion-rapida-latitud">Latitud (alternativa manual)</label>
          <input id="direccion-rapida-latitud" type="text" inputmode="decimal" [value]="latitud()" [disabled]="guardando()" [attr.aria-invalid]="!!errorUbicacion()" (input)="cambiarCoordenada('latitud', $any($event.target).value)" />
          <label for="direccion-rapida-longitud">Longitud (alternativa manual)</label>
          <input id="direccion-rapida-longitud" type="text" inputmode="decimal" [value]="longitud()" [disabled]="guardando()" [attr.aria-invalid]="!!errorUbicacion()" (input)="cambiarCoordenada('longitud', $any($event.target).value)" />
          @if (errorUbicacion(); as error) { <p role="alert">{{ error }}</p> }
          @if (avisoRango()) { <p role="status">{{ avisoRango() }}</p> }
          @if (avisoCobertura()) { <p role="status">{{ avisoCobertura() }}</p> }
          @if (aviso()) { <p role="alert">{{ aviso() }}</p> }
          <button type="submit" [disabled]="guardando()">{{ guardando() ? 'Guardando…' : 'Guardar y usar esta dirección' }}</button>
          <button type="button" class="enlace" [disabled]="guardando()" (click)="cancelada.emit()">Cancelar</button>
        </form>
      }
    </section>
  `,
})
export class DireccionRapidaComponent implements OnDestroy {
  private readonly api = inject(DireccionesService);
  private temporizador?: ReturnType<typeof setTimeout>;
  private consulta = 0;
  readonly total = input(0);
  readonly guardada = output<Direccion>();
  readonly cancelada = output<void>();
  readonly sesionVencida = output<void>();
  readonly limite = LIMITE_DIRECCIONES;
  readonly direccion = signal('');
  readonly referencia = signal('');
  readonly latitud = signal('');
  readonly longitud = signal('');
  readonly guardando = signal(false);
  readonly enviado = signal(false);
  readonly aviso = signal('');
  readonly avisoMapa = signal('');
  readonly avisoCobertura = signal('');
  readonly limiteAlcanzado = computed(() => this.total() >= LIMITE_DIRECCIONES);
  readonly avisoRango = computed(() =>
    fueraDeRangoEcuador(this.latitud(), this.longitud())
      ? 'Estas coordenadas parecen estar fuera de Ecuador. Compruébelas; esta ayuda no bloquea el guardado y el Backend decide la cobertura.'
      : '');
  readonly errorDireccion = computed(() =>
    this.enviado() && !textoValido(this.direccion(), true) ? 'Escriba una dirección válida de hasta 255 caracteres.' : null);
  readonly errorReferencia = computed(() =>
    this.enviado() && !textoValido(this.referencia(), false) ? 'Escriba una referencia válida de hasta 255 caracteres.' : null);
  readonly errorUbicacion = computed(() => {
    if (!this.enviado()) return null;
    const lat = this.latitud();
    const lon = this.longitud();
    if (!lat || !lon) return 'Para pedir a domicilio indique el punto en el mapa o ambas coordenadas.';
    if (!coordenadaValida(lat, 90) || !coordenadaValida(lon, 180)) return 'Indique latitud y longitud con hasta 8 decimales y dentro de sus límites.';
    return null;
  });

  ngOnDestroy(): void {
    this.cancelarCobertura();
  }

  marcarPunto(punto: PuntoMapa): void {
    if (this.guardando()) return;
    this.latitud.set(punto.latitud);
    this.longitud.set(punto.longitud);
    this.avisoMapa.set(`Punto elegido: latitud ${punto.latitud}, longitud ${punto.longitud}.`);
    this.programarCobertura();
  }

  mapaNoDisponible(mensaje: string): void {
    this.avisoMapa.set(mensaje);
  }

  cambiarCoordenada(campo: 'latitud' | 'longitud', valor: string): void {
    (campo === 'latitud' ? this.latitud : this.longitud).set(valor.trim());
    this.programarCobertura();
  }

  async guardar(): Promise<void> {
    if (this.guardando() || this.limiteAlcanzado()) return;
    this.enviado.set(true);
    this.aviso.set('');
    if (this.errorDireccion() || this.errorReferencia() || this.errorUbicacion()) return;
    this.cancelarCobertura();
    this.guardando.set(true);
    try {
      const guardada = await this.api.guardar({
        direccion: this.direccion().trim(), referencia: this.referencia().trim() || null,
        latitud: this.latitud(), longitud: this.longitud(), principal: this.total() === 0,
      });
      this.guardada.emit(guardada);
    } catch (error) {
      if (error instanceof DireccionError && error.estado === 401) this.sesionVencida.emit();
      else this.aviso.set(mensajeErrorDireccion(error));
    } finally {
      this.guardando.set(false);
    }
  }

  private cancelarCobertura(): number {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = undefined;
    return ++this.consulta;
  }

  private programarCobertura(): void {
    const consulta = this.cancelarCobertura();
    const lat = this.latitud();
    const lon = this.longitud();
    if (!coordenadaValida(lat, 90) || !coordenadaValida(lon, 180)) {
      this.avisoCobertura.set('');
      return;
    }
    this.avisoCobertura.set('Comprobando la cobertura de domicilio…');
    this.temporizador = setTimeout(async () => {
      this.temporizador = undefined;
      try {
        const dentro = await this.api.cobertura(lat, lon);
        if (consulta !== this.consulta) return;
        this.avisoCobertura.set(dentro
          ? 'El punto está dentro de la cobertura informativa de Junín. El Backend volverá a comprobarlo al cotizar.'
          : 'El punto está fuera de la cobertura de domicilio de Junín. Podrá guardarlo, pero no servirá para pedir a domicilio.');
      } catch (error) {
        if (consulta !== this.consulta) return;
        if (error instanceof DireccionError && error.estado === 401) { this.sesionVencida.emit(); return; }
        this.avisoCobertura.set('No se pudo verificar la cobertura. El Backend decidirá si admite domicilio.');
      }
    }, 350);
  }
}
