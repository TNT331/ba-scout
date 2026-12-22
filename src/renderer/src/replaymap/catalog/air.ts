import type { Builder, Mesh } from '../builder'

/** Air unit models by kind ('<category>.<us|ru>') */
export const AIR: Record<string, (b: Builder) => Mesh> = {}
