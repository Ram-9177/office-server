import type { Express } from 'express';
import { definitionOf, type RouteDefinition } from '../../src/http/route';

/** One route as Express holds it, and the definition it was made from, if `mountRoutes` made it. */
export interface Mounted {
  /** `GET /requests/:id` */
  name: string;
  definition: RouteDefinition | undefined;
}

interface Layer {
  name: string;
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] };
  handle: { stack?: Layer[] };
  regexp?: RegExp;
}

/**
 * Every route an app can answer, read from Express's own list, wherever it was added: by `mountRoutes`,
 * by hand, or inside a router mounted on the app. This looks inside Express 4, which only a test may do.
 */
export function routesOf(app: Express): Mounted[] {
  const found: Mounted[] = [];
  const walk = (layers: Layer[], under: string): void => {
    for (const layer of layers) {
      if (layer.route !== undefined) {
        const { path, methods, stack } = layer.route;
        for (const method of Object.keys(methods)) {
          found.push({
            name: `${method.toUpperCase()} ${under}${path}`,
            definition: stack.map((each) => definitionOf(each.handle)).find(Boolean),
          });
        }
      } else if (layer.name === 'router' && layer.handle.stack !== undefined) {
        walk(layer.handle.stack, `${under}(router)`);
      }
    }
  };
  walk((app as unknown as { _router: { stack: Layer[] } })._router.stack, '');
  return found;
}

/** The routes nobody guards: every route but `GET /health` that `mountRoutes` did not make. */
export function unguarded(app: Express): string[] {
  return routesOf(app)
    .filter((each) => each.definition === undefined && each.name !== 'GET (router)/health')
    .map((each) => each.name);
}
