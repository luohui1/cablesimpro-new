// Routes are written in code; nothing is generated. The address holds what a link should reopen: the conversation, the series
// and size. The rating workbench writes its own routes (the project and the run record being looked at).
import { useLayoutEffect } from 'react';
import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect, useRouterState } from '@tanstack/react-router';
import { validateAgentSearch } from '@/agent/project-draft';
import { ratingRoutes } from '@/rating/routes';
import { Shell } from '@/shell/shell';
import { signalStudioReady } from '@/shell/startup';
import { useHostEvents } from '@/state/queries';
import { typeRoutes } from '@/types/routes';
const AgentPage = lazyRouteComponent(() => import('@/agent/agent-page'), 'AgentPage');
const RunsPage = lazyRouteComponent(() => import('@/pages/workspace-records'), 'RunsPage');
const DeliveriesPage = lazyRouteComponent(() => import('@/pages/deliveries'), 'DeliveriesPage');
const MethodsPage = lazyRouteComponent(() => import('@/pages/validation-evidence'), 'ValidationEvidencePage');
const AccountCallbackPage = lazyRouteComponent(() => import('@/account/account-page'), 'AccountCallbackPage');
const LegacyHistoryPage = lazyRouteComponent(() => import('@/legacy/legacy-history-page'), 'LegacyHistoryPage');
const StudioLoginPage = lazyRouteComponent(() => import('@/account/login-page'), 'StudioLoginPage');
const FemPlanPage = lazyRouteComponent(() => import('@/pages/fem-plan-page'), 'FemPlanPage');
const RemoteResultsPage = lazyRouteComponent(() => import('@/remote-results/remote-results-page'), 'RemoteResultsPage');
const Gallery = lazyRouteComponent(() => import('@/pages/gallery'), 'Gallery');

function Root() {
  useHostEvents();
  const pathname = useRouterState({ select: state => state.location.pathname });
  useLayoutEffect(() => {
    // Login signals after its actual layout and account state arrive. Never reveal a transient home route.
    if (pathname !== '/' && pathname !== '/login') return signalStudioReady();
  }, [pathname]);
  return <Shell />;
}

const rootRoute = createRootRoute({ component: Root });
// Opening the product goes straight from its splash to login. Deep links remain usable independently.
const landingRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', beforeLoad: () => { throw redirect({ to: '/login', replace: true }); } });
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
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: StudioLoginPage });
const femPlanRoute = createRoute({ getParentRoute: () => rootRoute, path: '/fem-plan', component: FemPlanPage });
const accountRoute = createRoute({ getParentRoute: () => rootRoute, path: '/me', beforeLoad: () => { throw redirect({ to: '/library', hash: 'account', replace: true }); } });
const accountCallbackRoute = createRoute({ getParentRoute: () => rootRoute, path: '/auth/callback', component: AccountCallbackPage });
const legacyHistoryRoute = createRoute({ getParentRoute: () => rootRoute, path: '/legacy-history', component: LegacyHistoryPage });
const remoteResultsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/remote-results', component: RemoteResultsPage });
const runsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/runs', component: RunsPage });
const deliveriesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/deliveries', component: DeliveriesPage });
const methodsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/methods', component: MethodsPage });
const galleryRoute = createRoute({ getParentRoute: () => rootRoute, path: '/gallery', component: Gallery });

export const router = createRouter({ routeTree: rootRoute.addChildren([landingRoute, newAgentRoute, chatRoute, loginRoute, accountRoute, accountCallbackRoute, legacyHistoryRoute, femPlanRoute, remoteResultsRoute, runsRoute, deliveriesRoute, methodsRoute, ...typeRoutes(rootRoute), ...ratingRoutes(rootRoute), galleryRoute]) });

declare module '@tanstack/react-router' {
  interface Register { router: typeof router }
}
