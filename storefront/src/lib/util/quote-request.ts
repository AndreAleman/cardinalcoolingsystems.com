import { captureEvent } from "./posthog"

/*
  The link from a product to the contact form, and the events that
  measure it.

  A buyer who asks for a quote from a product page must land on
  /contact with that product already written into the form: part
  number, product name, every selected option (size, alloy, ...) and
  quantity. The header "Request A Quote" button uses the same link while
  the buyer is on a product page (see rememberQuoteContext), so no path
  off a product page reaches an empty form.

  Events (PostHog project 436706):
  - quote_requested: any "Request a quote" click that carries a product.
  - availability_requested: the out-of-stock "Ask about availability" click.
*/

export type QuoteIntent = "quote" | "availability"

export type QuoteContext = {
  productName?: string | null
  sku?: string | null
  /* Option title -> selected value, e.g. { "Size (Tube OD)": '1-1/2"', Alloy: "T304" } */
  options?: Record<string, string | undefined>
  quantity?: number
}

const OPTION_SEPARATOR = " | "

function selectedOptions(options: QuoteContext["options"]): [string, string][] {
  return Object.entries(options ?? {}).filter(
    (entry): entry is [string, string] => !!entry[1]
  )
}

/* The selected value of the first option whose title matches. */
function optionValue(options: QuoteContext["options"], pattern: RegExp): string | undefined {
  return selectedOptions(options).find(([title]) => pattern.test(title))?.[1]
}

export function quoteSize(context: QuoteContext): string | undefined {
  return optionValue(context.options, /size|diameter|\bod\b/i)
}

export function quoteAlloy(context: QuoteContext): string | undefined {
  return optionValue(context.options, /alloy|material|grade/i)
}

/* /{countryCode}/contact?part=...&product=...&options=...&qty=...&intent=... */
export function quoteHref(
  countryCode: string,
  context: QuoteContext,
  intent: QuoteIntent = "quote"
): string {
  const params = new URLSearchParams()
  if (context.sku) params.set("part", context.sku)
  if (context.productName) params.set("product", context.productName)
  const options = selectedOptions(context.options)
  if (options.length) {
    params.set(
      "options",
      options.map(([title, value]) => `${title}: ${value}`).join(OPTION_SEPARATOR)
    )
  }
  if (context.quantity && context.quantity > 0) params.set("qty", String(context.quantity))
  if (intent === "availability") params.set("intent", intent)
  const query = params.toString()
  return `/${countryCode}/contact${query ? `?${query}` : ""}`
}

export type QuotePrefill = {
  text: string
  intent: QuoteIntent
  part?: string
  product?: string
  category?: string
  options?: string
  /* One line naming what the buyer is asking about, for the form heading. */
  summary?: string
}

/* Reads the link above (and the category pages' ?category=) back into form text. */
export function quotePrefillFromSearch(search: string): QuotePrefill | null {
  const q = new URLSearchParams(search)
  const part = q.get("part") ?? undefined
  const product = q.get("product") ?? undefined
  const category = q.get("category") ?? undefined
  const options = q.get("options") ?? undefined
  const qty = q.get("qty") ?? undefined
  const intent: QuoteIntent = q.get("intent") === "availability" ? "availability" : "quote"
  if (!part && !product && !category) return null

  const optionLines = options ? options.split(OPTION_SEPARATOR).filter(Boolean) : []
  const lines = [
    intent === "availability" ? "Availability request: when can this ship?" : null,
    part || product ? `Part: ${[part, product].filter(Boolean).join(" — ")}` : null,
    category ? `Category: ${category}` : null,
    ...optionLines,
    `Quantity: ${qty ?? ""}`,
    optionLines.length ? null : "Size / connection: ",
  ].filter((line): line is string => line !== null)

  const summary = [product ?? part, ...optionLines.map((l) => l.split(": ").slice(1).join(": "))]
    .filter(Boolean)
    .join(", ")

  return {
    text: lines.join("\n"),
    intent,
    part,
    product,
    category,
    options,
    summary: summary || category,
  }
}

/* Fire the click event. `cta` says which button: product_page, sticky_bar, header, ... */
export function trackQuoteClick(
  context: QuoteContext,
  intent: QuoteIntent,
  cta: string
) {
  if (typeof window === "undefined") return
  const properties = {
    product_name: context.productName ?? undefined,
    product_size: quoteSize(context),
    product_alloy: quoteAlloy(context),
    product_sku: context.sku ?? undefined,
    source_page: window.location.pathname,
    cta,
  }
  captureEvent(
    intent === "availability" ? "availability_requested" : "quote_requested",
    properties
  )
}

/*
  The product page publishes what the buyer is looking at; the header
  quote buttons read it back at click time. Scoped to the pathname so a
  stale product never follows the buyer to another page.
*/
const CONTEXT_KEY = "ccs_quote_context"

type StoredContext = { pathname: string; href: string; context: QuoteContext }

export function rememberQuoteContext(countryCode: string, context: QuoteContext) {
  if (typeof window === "undefined") return
  try {
    const stored: StoredContext = {
      pathname: window.location.pathname,
      href: quoteHref(countryCode, context),
      context,
    }
    window.sessionStorage.setItem(CONTEXT_KEY, JSON.stringify(stored))
  } catch {
    // Storage blocked (private mode): the header button falls back to plain /contact.
  }
}

export function currentQuoteContext(): StoredContext | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(CONTEXT_KEY)
    if (!raw) return null
    const stored = JSON.parse(raw) as StoredContext
    return stored.pathname === window.location.pathname ? stored : null
  } catch {
    return null
  }
}
