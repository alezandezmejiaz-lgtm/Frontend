import { Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent } from '@ionic/angular';

import {
  CatalogoExploradorComponent,
  type EstadoCatalogoVista,
  type ProductoCatalogoVista,
} from './catalogo-explorador.component';
import { CATALOGO_GATEWAY } from './catalogo-gateway';
import { CatalogoPublicoGateway } from './catalogo-publico.gateway';

@Component({
  selector: 'app-catalogo-page',
  standalone: true,
  imports: [IonContent, RouterLink, CatalogoExploradorComponent],
  providers: [{ provide: CATALOGO_GATEWAY, useClass: CatalogoPublicoGateway }],
  templateUrl: './catalogo.page.html',
  styleUrl: './catalogo.page.scss',
})
export class CatalogoPage implements OnInit, OnDestroy {
  protected readonly estado = signal<EstadoCatalogoVista>('sin-servicio');
  protected readonly productos = signal<readonly ProductoCatalogoVista[]>([]);

  private readonly gateway = inject(CATALOGO_GATEWAY);
  private solicitudActual = 0;
  private destruido = false;

  ngOnInit(): void {
    this.cargarCatalogo();
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.solicitudActual++;
  }

  protected cargarCatalogo(): void {
    if (this.destruido) return;
    const solicitud = ++this.solicitudActual;
    this.productos.set([]);

    // El proveedor predeterminado no accede a red; una pantalla no concede permisos.
    if (!this.gateway.disponible) {
      this.estado.set('sin-servicio');
      return;
    }

    this.estado.set('cargando');
    void Promise.resolve()
      .then(() => this.gateway.consultarProductos())
      .then((productos) => {
        if (!this.vigente(solicitud)) return;
        if (!Array.isArray(productos)) throw new Error('Respuesta de catálogo no válida');
        this.productos.set(productos);
        this.estado.set('listo');
      })
      .catch(() => {
        if (!this.vigente(solicitud)) return;
        this.productos.set([]);
        this.estado.set('error');
      });
  }

  private vigente(solicitud: number): boolean {
    return !this.destruido && solicitud === this.solicitudActual;
  }
}
