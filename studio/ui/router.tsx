// Routes are written in code; nothing is generated. The address holds what a link should reopen: the conversation, the series
// and size. The rating workbench writes its own routes (the project and the run record being looked at).
import { useLayoutEffect } from 'react';
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router';
import { validateAgentSearch } from '@/agent/project-draft';
import { ratingRoutes } from '@/rating/routes';
import { Shell } from '@/shell/shell';
import { useHostEvents } from '@/state/queries';
import { typeRoutes } from '@/types/routes';
const AgentPage = lazyRouteComponent(() => import('@/agent/agent-page'), 'AgentPage');
const RunsPage = lazyRouteComponent(() => import('@/pages/workspace-records'), 'RunsPage');
const DeliveriesPage = lazyRouteComponent(() => import('@/pages/deliveries'), 'DeliveriesPage');
const MethodsPage = lazyRouteComponent(() => import('@/pages/validation-evidence'), 'ValidationEvidencePage');
const Gallery = lazyRouteComponent(() => import('@/pages/gallery'), 'Gallery');

function Root() {
  useHostEvents();
  useLayoutEffect(() => { window.dispatchEvent(new Event('cable-studio:ready')); }, []);
  return <Shell />;
}

const rootRoute = createRootRoute({ component: Root });
// A cold launch opens the real workbench; explicit Agent and saved-run links remain separate.
const landingRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', beforeLoad: () => { throw redirect({ to: '/library', replace: true }); } });
const newAgentRoute = createRoute({ getParentRoute: () => rootRoute, path: '/agent', validateSearch: validateAgentSearch, component: NewAgentPage });
function NewAgentPage() {
  const search = newAgentRoute.useSearch();
  return <AgentPage key={`new:${search.project ?? ''}:${search.revision ?? ''}:${search.run ?? ''}:${search.task ?? ''}:${search.spec ?? ''}:${search.version ?? ''}:${search.cadInvalid ? 'invalid-cad' : search.cad ? 'cad' : ''}`} search={search} />;
}
const chatRoute = createRoute({ getParentRoute: () => rootRoute, path: '/chat/$sessionId', component: ChatPage });
function ChatPage() {
  const { sessionId } = chatRoute.useParams();
  return <AgentPage key={sessionId} sessionId={sessionId} />;
}
const runsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/runs', component: RunsPage });
const deliveriesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/deliveries', component: DeliveriesPage });
const methodsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/methods', component: MethodsPage });
const galleryRoute = createRoute({ getParentRoute: () => rootRoute, path: '/gallery', component: Gallery });

export const router = createRouter({ routeTree: rootRoute.addChildren([landingRoute, newAgentRoute, chatRoute, runsRoute, deliveriesRoute, methodsRoute, ...typeRoutes(rootRoute), ...ratingRoutes(rootRoute), galleryRoute]) });

declare module '@tanstack/react-router' {
  interface Register { router: typeof router }
}
