import { inject } from '@angular/core';
import { Router, type CanActivateFn, type Routes } from '@angular/router';
import { SesionService } from './acceso/sesion.service';

export const tiendaGuard: CanActivateFn = async () => {
  const sesion = inject(SesionService);
  const router = inject(Router);
  return sesion.tieneSesion && await sesion.perfilUsuario() ? true : router.parseUrl('/acceso');
};

export const routes: Routes = [
  {
    path: 'acceso',
    loadComponent: () => import('./acceso/acceso.page').then((m) => m.AccesoPage),
  },
  {
    path: 'tienda',
    canActivate: [tiendaGuard],
    loadComponent: () => import('./demo/tienda.page').then((m) => m.TiendaPage),
  },
  {
    path: 'cuenta',
    canActivate: [tiendaGuard],
    loadComponent: () => import('./cuenta/cuenta.page').then((m) => m.CuentaPage),
  },
  {
    // Acceso informativo, sin catálogo ni operaciones protegidas hasta aprobar sesión y contrato Backend.
    path: 'catalogo',
    loadComponent: () => import('./catalogo/catalogo.page').then((m) => m.CatalogoPage),
  },
  {
    path: 'home',
    loadComponent: () => import('./home/home.page').then((m) => m.HomePage),
  },
  {
    path: '',
    redirectTo: 'acceso',
    pathMatch: 'full',
  },
];
