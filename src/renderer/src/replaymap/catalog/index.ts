import type { Mesh } from '../builder'
import type { Builder } from '../builder'
import { GROUND } from './ground'
import { AIR } from './air'

/** Models by kind ('<category>.<us|ru>'): each draws into a fresh Builder and returns b.done(air) */
export const CATALOG: Record<string, (b: Builder) => Mesh> = { ...GROUND, ...AIR }
