import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { SesionService } from '../acceso/sesion.service';

interface Producto {
  id: number;
  nombre: string;
  categoria: string;
  presentacion: string;
  precio: number;
  disponible: boolean;
  stock: number;
  imagen: string;
  imagenUrl?: string;
}

/** API local de demostración, alcanzada desde el emulador mediante adb reverse. */
const BASE = 'http://localhost:3000/';
const API = `${BASE}api/demo/catalogo`;

@Component({
  selector: 'app-tienda',
  templateUrl: 'tienda.page.html',
  styleUrls: ['tienda.page.scss'],
  imports: [IonContent],
})
export class TiendaPage implements OnInit, OnDestroy {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  readonly mensaje = signal('');
  readonly productos = signal<Producto[]>([]);
  readonly categoria = signal('Todas');
  readonly vista = signal<'catalogo' | 'carrito'>('catalogo');
  readonly carrito = signal<{ producto: Producto; cantidad: number }[]>([]);
  readonly categorias = computed(() => ['Todas', ...new Set(this.productos().map((p) => p.categoria))]);

  readonly soloDisponibles = signal(false);
  readonly orden = signal<'original' | 'precio-asc' | 'precio-desc'>('original');
  /** Combina categoría, disponibilidad y orden sobre el resultado de la búsqueda (RF-033 a RF-036). */
  readonly visibles = computed(() => {
    const lista = this.productos().filter(
      (p) =>
        (this.categoria() === 'Todas' || p.categoria === this.categoria()) &&
        (!this.soloDisponibles() || p.disponible),
    );
    const orden = this.orden();
    if (orden === 'original') return lista;
    return lista.sort((a, b) => (orden === 'precio-asc' ? a.precio - b.precio : b.precio - a.precio));
  });
  readonly unidades = computed(() => this.carrito().reduce((t, l) => t + l.cantidad, 0));
  readonly subtotal = computed(
    () => this.carrito().reduce((t, l) => t + Math.round(l.producto.precio * 100) * l.cantidad, 0) / 100,
  );

  private texto = '';
  private solicitud = 0;

  private readonly alVolver = () => {
    if (document.visibilityState === 'visible') void this.cargar();
  };

  ngOnInit(): void {
    document.addEventListener('visibilitychange', this.alVolver);
    void this.cargar();
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.alVolver);
  }

  async cerrarSesion(): Promise<void> {
    await this.sesion.cerrar();
    await this.router.navigateByUrl('/acceso');
  }

  verCatalogo(): void {
    this.vista.set('catalogo');
    void this.cargar();
  }

  /** Pulsar de nuevo el orden activo vuelve al orden original. */
  ordenar(sentido: 'precio-asc' | 'precio-desc'): void {
    this.orden.set(this.orden() === sentido ? 'original' : sentido);
  }

  /** Al abrir el carrito se consulta el catálogo completo para retirar lo desactivado (RF-028). */
  verCarrito(): void {
    this.vista.set('carrito');
    void this.cargar('');
  }

  imagenDe(p: Producto): string {
    return p.imagenUrl ? BASE + p.imagenUrl : 'assets/productos/' + p.imagen;
  }

  async cargar(texto = this.texto): Promise<void> {
    this.texto = texto;
    const actual = ++this.solicitud;
    this.estado.set('cargando');
    try {
      const respuesta = await fetch(`${API}?nombre=${encodeURIComponent(texto)}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (actual !== this.solicitud) return;
      if (respuesta.status === 400) {
        return this.fallar('Búsqueda no válida: use solo letras y números (máximo 40).');
      }
      if (!respuesta.ok) return this.fallar(`El servicio respondió con error ${respuesta.status}.`);
      const cuerpo = (await respuesta.json()) as { datos: Producto[] };
      if (actual !== this.solicitud) return;
      this.productos.set(cuerpo.datos);
      this.ajustarCarrito(cuerpo.datos);
      this.estado.set('listo');
    } catch {
      if (actual === this.solicitud) this.fallar('No se pudo conectar con el servicio.');
    }
  }

  cantidadDe(id: number): number {
    return this.carrito().find((l) => l.producto.id === id)?.cantidad ?? 0;
  }

  /** Suma o resta unidades sin superar las existencias ni agregar agotados (RF-028, RF-040 a RF-042). */
  cambiar(producto: Producto, delta: number): void {
    const cantidad = Math.max(0, Math.min(producto.stock, this.cantidadDe(producto.id) + delta));
    const resto = this.carrito().filter((l) => l.producto.id !== producto.id);
    const indice = this.carrito().findIndex((l) => l.producto.id === producto.id);
    if (cantidad > 0) resto.splice(indice < 0 ? resto.length : indice, 0, { producto, cantidad });
    this.carrito.set(resto);
  }

  eliminar(id: number): void {
    this.carrito.set(this.carrito().filter((l) => l.producto.id !== id));
  }

  vaciar(): void {
    this.carrito.set([]);
  }

  // Actualiza precio y existencias de lo que ya está en el carrito.
  private ajustarCarrito(datos: Producto[]): void {
    // Sin texto de búsqueda la respuesta es el catálogo completo: lo ausente ya no está activo.
    const completo = this.texto === '';
    this.carrito.set(
      this.carrito()
        .map((l) => {
          const actual = datos.find((p) => p.id === l.producto.id);
          const producto = actual ?? l.producto;
          return { producto, cantidad: !actual && completo ? 0 : Math.min(l.cantidad, producto.stock) };
        })
        .filter((l) => l.cantidad > 0),
    );
  }

  private fallar(mensaje: string): void {
    this.mensaje.set(mensaje);
    this.estado.set('error');
  }
}
