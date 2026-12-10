import type { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'acceso',
    loadComponent: () => import('./acceso/acceso.page').then((m) => m.AccesoPage),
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
