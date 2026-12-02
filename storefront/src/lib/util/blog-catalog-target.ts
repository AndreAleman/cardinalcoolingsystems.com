/*
  Which catalog category a blog post points to (the blog -> catalog CTA,
  modules/blog/components/product-cta). No "use client" on purpose: the
  server-rendered post page picks the target, the client CTA renders it.
*/

export type BlogCatalogTarget = {
  /* Category handle, or null for the whole catalog (/store). */
  handle: string | null
  label: string
}

const TARGETS: { pattern: RegExp; target: BlogCatalogTarget }[] = [
  { pattern: /valve/i, target: { handle: "valves", label: "sanitary valves" } },
  { pattern: /tub(e|ing)|pip(e|ing)/i, target: { handle: "tubes", label: "stainless steel tubing" } },
  { pattern: /fitting|clamp|ferrule|elbow|tee|gasket|weld/i, target: { handle: "fittings", label: "sanitary fittings" } },
]

/* The catalog category a post is about, from its title first, then its categories. */
export function blogCatalogTarget(title: string, categories: string[] = []): BlogCatalogTarget {
  for (const text of [title, categories.join(" ")]) {
    // The product named first in the text wins ("Piping, fittings and valves" -> tubes).
    const match = TARGETS.map((t) => ({ target: t.target, at: text.search(t.pattern) }))
      .filter((m) => m.at >= 0)
      .sort((a, b) => a.at - b.at)[0]
    if (match) return match.target
  }
  return { handle: null, label: "stainless steel fittings, valves and tubing" }
}
