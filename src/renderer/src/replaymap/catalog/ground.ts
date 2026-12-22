import type { Builder, Mesh } from '../builder'

/** Ground unit models by kind ('<category>.<us|ru>') */
export const GROUND: Record<string, (b: Builder) => Mesh> = {}
