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
import { EventosCatalogoService, type AvisoCatalogo } from '../demo/eventos-catalogo.service';
import { PedidosService } from '../demo/pedidos.service';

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
  private readonly eventos = inject(EventosCatalogoService);
  private readonly negocio = inject(PedidosService);
  private solicitudActual = 0;
  private destruido = false;
  private activa = true;
  private desuscribir: (() => void) | null = null;
  private readonly recibirEvento = (aviso: AvisoCatalogo): void => {
    if (!this.activa || document.visibilityState === 'hidden') return;
    if (aviso === 'catalogo' || aviso === 'sondeo') this.cargarCatalogo(true);
    if (aviso === 'negocio') void this.negocio.informacionNegocio();
  };

  ionViewWillEnter(): void {
    this.activa = true;
    this.eventos.activar(this.recibirEvento, true);
    this.cargarCatalogo(true);
  }

  ionViewWillLeave(): void {
    this.activa = false;
    this.eventos.activar(this.recibirEvento, false);
  }

  ngOnInit(): void {
    this.desuscribir = this.eventos.suscribir(this.recibirEvento);
    this.eventos.activar(this.recibirEvento, true);
    this.cargarCatalogo();
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.activa = false;
    this.eventos.activar(this.recibirEvento, false);
    this.desuscribir?.();
    this.solicitudActual++;
  }

  protected cargarCatalogo(enSegundoPlano = false): void {
    if (this.destruido || !this.activa || document.visibilityState === 'hidden') return;
    const solicitud = ++this.solicitudActual;
    if (!enSegundoPlano) this.productos.set([]);

    // El proveedor predeterminado no accede a red; una pantalla no concede permisos.
    if (!this.gateway.disponible) {
      this.estado.set('sin-servicio');
      return;
    }

    if (!enSegundoPlano) this.estado.set('cargando');
    void Promise.resolve()
      .then(() => this.gateway.consultarProductos())
      .then((productos) => {
        if (!this.vigente(solicitud)) return;
        if (!Array.isArray(productos)) throw new Error('Respuesta de catálogo no válida');
        if (JSON.stringify(productos) !== JSON.stringify(this.productos())) this.productos.set(productos);
        this.estado.set('listo');
      })
      .catch(() => {
        if (!this.vigente(solicitud)) return;
        if (!enSegundoPlano) {
          this.productos.set([]);
          this.estado.set('error');
        }
      });
  }

  private vigente(solicitud: number): boolean {
    return !this.destruido && solicitud === this.solicitudActual;
  }
}
