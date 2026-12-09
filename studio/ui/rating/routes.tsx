// The routes of the rating workbench, written here and handed to the router under its root. The address holds what a link
// should reopen: the cable a new project starts with (/workbench?model=<library id>), the project and the run record shown
// (/p/<project>?run=<record>).
import { validateProjectSearch } from '@/agent/preflight-input';
import { createRoute, lazyRouteComponent, type AnyRoute } from '@tanstack/react-router';

export function ratingRoutes<Parent extends AnyRoute>(parent: Parent) {
  const entry = createRoute({
    getParentRoute: () => parent,
    path: '/workbench',
    validateSearch: (search: Record<string, unknown>): { model?: string; new?: true; list?: true } => ({
      ...(typeof search.model === 'string' && search.model ? { model: search.model } : {}),
      ...(search.new === true || search.new === 'true' ? { new: true as const } : {}),
      ...(search.list === true || search.list === 'true' ? { list: true as const } : {}),
    }),
    component: lazyRouteComponent(() => import('./entry-page'), 'EntryPage'),
  });
  const air = createRoute({
    getParentRoute: () => parent,
    path: '/air-rating',
    component: lazyRouteComponent(() => import('./air-rating-page'), 'AirRatingPage'),
  });
  const periodic = createRoute({
    getParentRoute: () => parent,
    path: '/periodic-rating',
    component: lazyRouteComponent(() => import('./periodic-rating-page'), 'PeriodicRatingPage'),
  });
  const emergency = createRoute({
    getParentRoute: () => parent,
    path: '/emergency-rating',
    component: lazyRouteComponent(() => import('./emergency-rating-page'), 'EmergencyRatingPage'),
  });
  const project = createRoute({
    getParentRoute: () => parent,
    path: '/p/$projectId',
    validateSearch: validateProjectSearch,
    component: lazyRouteComponent(() => import('./project-page'), 'ProjectPage'),
  });
  return [entry, air, periodic, emergency, project] as const;
}
