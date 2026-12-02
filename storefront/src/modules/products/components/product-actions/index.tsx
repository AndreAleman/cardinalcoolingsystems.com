"use client"

import { isEqual } from "lodash"
import { useParams, usePathname, useSearchParams } from "next/navigation"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast, ToastContainer } from "react-toastify"
import "react-toastify/dist/ReactToastify.css"

import { useIntersection } from "@lib/hooks/use-in-view"
import MobileActions from "./mobile-actions"
import ProductPrice from "../product-price"
import BulkPricingModal from "../bulk-pricing-modal"
import { addToCart } from "@lib/data/cart"
import { notifyCartUpdated } from "@lib/hooks/use-cart-count"
import { HttpTypes } from "@medusajs/types"
import Link from "next/link"
import {
  catalogQuoteOnlyReason,
  isProductQuoteOnly,
} from "@lib/util/quote-only"
import {
  isStainlessTubeProduct,
  STAINLESS_TUBE_PAGE_PATH,
  stainlessTubeQuoteHref,
} from "@lib/stainless-tube"
import {
  quoteHref as contactQuoteHref,
  rememberQuoteContext,
  trackQuoteClick,
  type QuoteContext,
  type QuoteIntent,
} from "@lib/util/quote-request"
import {
  TUBE_STICK_FT,
  isTubeItem,
  roundUpToSticks,
  roundedUpNote,
  sticksLabel,
} from "@lib/util/tube-sticks"

type ProductActionsProps = {
  product: HttpTypes.StoreProduct
  region: HttpTypes.StoreRegion
  disabled?: boolean
  selectedVariant?: HttpTypes.StoreProductVariant | null
}

const optionsAsKeymap = (variantOptions: any) => {
  return variantOptions?.reduce((acc: Record<string, string | undefined>, varopt: any) => {
    if (varopt.option && varopt.value !== null && varopt.value !== undefined) {
      acc[varopt.option.title] = varopt.value
    }
    return acc
  }, {})
}

export default function ProductActions({
  product,
  region,
  disabled,
  selectedVariant: initialSelectedVariant,
}: ProductActionsProps) {
  const pathname = usePathname()
  const searchParams = useSearchParams()

  // Initialize options from the server-resolved variant (or the only variant)
  // so the very first render — including SSR HTML — has the variant selected
  // and shows "Add To Cart" rather than the "Select options" placeholder.
  // Without this, Googlebot's static crawl of feed deeplinks (?size=...&alloy=...)
  // sees a disabled placeholder and flags the page as missing a buy button.
  const [options, setOptions] = useState<Record<string, string | undefined>>(() => {
    if (initialSelectedVariant) {
      return optionsAsKeymap(initialSelectedVariant.options) ?? {}
    } else if (product.variants?.length === 1) {
      return optionsAsKeymap(product.variants[0].options) ?? {}
    }
    return {}
  })
  const [isAdding, setIsAdding] = useState(false)
  const [quantity, setQuantity] = useState(1)
  const quantityState = quantity
  // Tube only: the raw text while the buyer types, committed (rounded up to
  // whole 20 ft sticks) on blur, plus the note shown when it was rounded.
  const [tubeDraft, setTubeDraft] = useState<string | null>(null)
  const [tubeNote, setTubeNote] = useState<string | null>(null)
  const [bulkModalOpen, setBulkModalOpen] = useState(false)
  const countryCode = useParams().countryCode as string

  // Sync on subsequent prop changes (e.g. client-side navigation between variants).
  useEffect(() => {
    if (initialSelectedVariant) {
      const variantOptions = optionsAsKeymap(initialSelectedVariant.options)
      setOptions(variantOptions ?? {})
    } else if (product.variants?.length === 1) {
      const variantOptions = optionsAsKeymap(product.variants[0].options)
      setOptions(variantOptions ?? {})
    }
  }, [initialSelectedVariant, product.variants])

  const selectedVariant = useMemo(() => {
    if (!product.variants || product.variants.length === 0) return
    return product.variants.find((v) => {
      const variantOptions = optionsAsKeymap(v.options)
      return isEqual(variantOptions, options)
    })
  }, [product.variants, options])

  useEffect(() => {
    if (selectedVariant && Object.keys(options).length > 0) {
      const params = new URLSearchParams()
      selectedVariant.options?.forEach((opt: any) => {
        if (opt.option?.title && opt.value) {
          // Strip parentheses (e.g. "Size (Tube OD)" -> "size") so URLs match
          // the product-feed format and the server-side findVariantByOptions lookup.
          const optionName = opt.option.title
            .toLowerCase()
            .replace(/\s*\([^)]*\)/g, "")
            .trim()
          let optionValue = opt.value.toLowerCase()
          optionValue = optionValue.replace(/["'']/g, "in").replace(/\s+/g, "")
          params.set(optionName, optionValue)
        }
      })
      const queryString = params.toString()
      const newUrl = queryString ? `${pathname}?${queryString}` : pathname
      if (queryString !== searchParams.toString()) {
        window.history.replaceState(null, "", newUrl)
      }
      window.dispatchEvent(new CustomEvent("variant-selected", { detail: { variant: selectedVariant } }))
    }
  }, [selectedVariant, pathname, options, searchParams])

  const setOptionValue = (title: string, value: string) => {
    setOptions((prev) => ({ ...prev, [title]: value }))
  }

  const getAvailableOptionValues = (optionTitle: string) => {
    const values = new Set<string>()
    const otherSelectedOptions = Object.entries(options).reduce((acc, [key, val]) => {
      if (key !== optionTitle && val) acc[key] = val
      return acc
    }, {} as Record<string, string>)

    product.variants?.forEach((variant) => {
      const variantOptions = optionsAsKeymap(variant.options)
      const matchesOtherOptions = Object.entries(otherSelectedOptions).every(
        ([key, value]) => variantOptions[key] === value
      )
      if (matchesOtherOptions && variantOptions[optionTitle]) {
        values.add(variantOptions[optionTitle])
      }
    })

    return Array.from(values).sort((a, b) => {
      const numA = parseFloat(a.replace(/[^0-9.]/g, ""))
      const numB = parseFloat(b.replace(/[^0-9.]/g, ""))
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB
      return a.localeCompare(b)
    })
  }

  const inStock = useMemo(() => {
    if (selectedVariant && !selectedVariant.manage_inventory) return true
    if (selectedVariant?.allow_backorder) return true
    if (selectedVariant?.manage_inventory && (selectedVariant?.inventory_quantity || 0) > 0) return true
    return false
  }, [selectedVariant])

  // Quote-only logic (lib/util/quote-only.ts): requires_quote metadata on the
  // product or variant, or no payable price ($0 / missing). With no variant
  // selected yet, the product is quote-only when none of its variants can be
  // bought, so the buyer sees the quote path right away.
  const quoteOnlyReason = selectedVariant
    ? catalogQuoteOnlyReason(product, selectedVariant)
    : isProductQuoteOnly(product)
      ? catalogQuoteOnlyReason(product, product.variants?.[0])
      : null
  const requiresQuote = quoteOnlyReason === "quote-only part"
  const hasNoPrice = quoteOnlyReason === "price unavailable"
  const isQuoteOnly = quoteOnlyReason !== null

  // Polished tube is priced per order: its quote CTA opens the stainless
  // tubing page's form, pre-filled with the selected SKU. Every other
  // quote-only product keeps the contact page.
  const isTube = isStainlessTubeProduct(product)

  const availableStock = useMemo(() => {
    if (!selectedVariant?.manage_inventory) return null
    return selectedVariant?.inventory_quantity || 0
  }, [selectedVariant])

  // Tube is priced per foot and sold in 20 ft sticks (lib/util/tube-sticks.ts):
  // the quantity is feet, min 20, step 20.
  const isTubeVariant = isTubeItem({
    sku: selectedVariant?.sku,
    metadata: selectedVariant?.metadata as Record<string, unknown> | null,
    productHandle: selectedVariant ? product.handle : null,
    productMetadata: selectedVariant ? (product.metadata as Record<string, unknown> | null) : null,
  })
  const step = isTubeVariant ? TUBE_STICK_FT : 1
  const minQuantity = step
  const maxQuantity = isTubeVariant
    ? availableStock
      ? Math.max(TUBE_STICK_FT, Math.floor(availableStock / TUBE_STICK_FT) * TUBE_STICK_FT)
      : TUBE_STICK_FT * 100
    : availableStock || 999

  // Switching between tube and non-tube variants resets to a valid quantity.
  useEffect(() => {
    setTubeDraft(null)
    setTubeNote(null)
    setQuantity((q) => (isTubeVariant ? roundUpToSticks(q) : q % TUBE_STICK_FT === 0 && q >= TUBE_STICK_FT ? 1 : q))
  }, [isTubeVariant])

  const actionsRef = useRef<HTMLDivElement>(null)
  const inView = useIntersection(actionsRef, "0px")

  const handleQuantityChange = (newQuantity: number) => {
    setTubeDraft(null)
    setTubeNote(null)
    setQuantity(Math.max(minQuantity, Math.min(newQuantity, maxQuantity)))
  }

  /* Tube: typed feet round up to whole sticks, with a note when they did. */
  const commitTubeDraft = (): number => {
    if (tubeDraft === null) return quantity
    const requested = parseInt(tubeDraft, 10)
    const rounded = Math.min(roundUpToSticks(requested), maxQuantity)
    setQuantity(rounded)
    setTubeDraft(null)
    setTubeNote(roundedUpNote(requested, rounded))
    return rounded
  }

  const handleAddToCart = async () => {
    if (!selectedVariant?.id || isQuoteOnly) return
    const quantity = isTubeVariant ? commitTubeDraft() : quantityState
    setIsAdding(true)
    try {
      await addToCart({ variantId: selectedVariant.id, quantity, countryCode })
      notifyCartUpdated()
      if (typeof window !== "undefined") {
        window.dataLayer = window.dataLayer || []
        window.dataLayer.push({
          event: "add_to_cart",
          ecommerce: {
            currency: "USD",
            value: (selectedVariant.calculated_price?.calculated_amount || 0) * quantity,
            items: [{
              item_id: selectedVariant.sku || selectedVariant.id,
              item_name: product.title,
              item_category: product.categories?.[0]?.name || "Uncategorized",
              price: selectedVariant.calculated_price?.calculated_amount || 0,
              quantity,
            }],
          },
        })
      }
      toast.success(
        isTubeVariant
          ? `✓ Added ${sticksLabel(quantity)} to cart!`
          : `✓ Added ${quantity} ${quantity > 1 ? "items" : "item"} to cart!`,
        { position: "bottom-right", autoClose: 3000 }
      )
      setQuantity(minQuantity)
      setTubeNote(null)
    } catch (error) {
      console.error("Failed to add to cart:", error)
      toast.error("Failed to add item to cart. Please try again.", { position: "bottom-right", autoClose: 3000 })
    } finally {
      setIsAdding(false)
    }
  }

  const stockStatus = useMemo(() => {
    if (!selectedVariant) return null
    if (!inStock) return { message: "Out of stock", color: "#dc2626" }
    if (availableStock && availableStock <= 5) return { message: `Only ${availableStock} left`, color: "#d97706" }
    if (availableStock) return { message: `${availableStock} in stock`, color: "#16a34a" }
    return { message: "In stock", color: "#16a34a" }
  }, [selectedVariant, inStock, availableStock])

  // Carry the part into the contact form (lib/util/quote-request.ts): part
  // number, product name, every selected option (size, alloy) and quantity,
  // so the buyer never re-types what they were looking at.
  const optionsKey = JSON.stringify(options)
  const quoteContext: QuoteContext = useMemo(
    () => ({
      productName: product.title,
      sku: selectedVariant?.sku,
      options,
      quantity: selectedVariant ? quantity : undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [product.title, selectedVariant?.sku, optionsKey, quantity, !!selectedVariant]
  )
  const quoteHref = isTube
    ? stainlessTubeQuoteHref(countryCode, selectedVariant?.sku)
    : contactQuoteHref(countryCode, quoteContext)
  const availabilityHref = contactQuoteHref(countryCode, quoteContext, "availability")
  const outOfStock = !!selectedVariant && !inStock && !isQuoteOnly
  const trackQuote = (cta: string, intent: QuoteIntent = "quote") =>
    trackQuoteClick(quoteContext, intent, cta)

  // The header "Request A Quote" button reads this while the buyer is on
  // this page, so it carries the same product. Tube keeps its own form.
  useEffect(() => {
    if (!isTube) rememberQuoteContext(countryCode, quoteContext)
  }, [isTube, countryCode, quoteContext])

  return (
    <>
      <ToastContainer />
      <BulkPricingModal
        isOpen={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        productTitle={product.title ?? undefined}
        productSku={selectedVariant?.sku ?? undefined}
      />

      <div className="flex flex-col gap-y-6" ref={actionsRef}>

        {/* Price */}
        <ProductPrice product={product} variant={selectedVariant} />

        {/* Option selectors — 2 col grid with custom arrow */}
        {(product.variants?.length ?? 0) > 1 && (
          <div className="flex flex-col gap-y-4">
            <p className="text-sm font-medium" style={{ color: "#111111" }}>Select Options</p>
            <div className={`grid gap-3 ${(product.options?.length ?? 0) >= 2 ? "grid-cols-2" : "grid-cols-1"}`}>
              {(product.options || []).map((option) => {
                const availableValues = getAvailableOptionValues(option.title ?? "")
                const currentValue = options[option.title ?? ""]
                return (
                  <div key={option.id} className="flex flex-col gap-y-1.5">
                    <label htmlFor={`option-${option.id}`} className="text-xs font-medium" style={{ color: "#6b7280" }}>
                      {option.title}
                    </label>
                    {/* Wrapper for custom chevron */}
                    <div className="relative">
                      <select
                        id={`option-${option.id}`}
                        value={currentValue || ""}
                        onChange={(e) => setOptionValue(option.title ?? "", e.target.value)}
                        disabled={!!disabled || isAdding || availableValues.length === 0}
                        className="w-full px-3 py-2.5 pr-9 text-sm border border-gray-200 bg-white focus:outline-none focus:border-gray-400 disabled:opacity-50 disabled:cursor-not-allowed appearance-none"
                        style={{ borderRadius: "5px", color: currentValue ? "#111111" : "#9ca3af" }}
                        data-testid="product-options"
                      >
                        <option value="" disabled>
                          {availableValues.length === 0 ? `No ${option.title}` : `Select ${option.title}`}
                        </option>
                        {availableValues.map((value) => (
                          <option key={value} value={value}>{value}</option>
                        ))}
                      </select>
                      {/* Custom chevron */}
                      <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
                        <svg className="w-4 h-4" style={{ color: "#9ca3af" }} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                        </svg>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Quantity + stock */}
        {selectedVariant && (inStock || isQuoteOnly) && (
          <div className="flex flex-col gap-y-2">
            <p className="text-sm font-medium" style={{ color: "#111111" }}>
              {isTubeVariant ? "Length (ft)" : "Quantity"}
            </p>
            <div className="flex items-center justify-between">
              <div className="flex items-center border border-gray-200" style={{ borderRadius: "5px" }}>
                <button
                  onClick={() => handleQuantityChange(quantity - step)}
                  disabled={quantity <= minQuantity || !!disabled || isAdding}
                  className="w-10 h-10 flex items-center justify-center hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  aria-label="Decrease quantity"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" />
                  </svg>
                </button>
                <input
                  type="number"
                  min={minQuantity}
                  step={step}
                  max={maxQuantity}
                  value={isTubeVariant && tubeDraft !== null ? tubeDraft : quantity}
                  onChange={(e) =>
                    isTubeVariant
                      ? setTubeDraft(e.target.value)
                      : handleQuantityChange(parseInt(e.target.value) || 1)
                  }
                  onBlur={() => {
                    if (isTubeVariant) commitTubeDraft()
                  }}
                  disabled={!!disabled || isAdding}
                  aria-label={isTubeVariant ? "Quantity in feet (20 ft sticks)" : "Quantity"}
                  className={`${isTubeVariant ? "w-16" : "w-12"} h-10 text-center text-sm font-medium border-0 focus:ring-0 focus:outline-none bg-transparent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                  style={{ color: "#111111" }}
                />
                <button
                  onClick={() => handleQuantityChange(quantity + step)}
                  disabled={quantity + step > maxQuantity || !!disabled || isAdding}
                  className="w-10 h-10 flex items-center justify-center hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  aria-label="Increase quantity"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                  </svg>
                </button>
              </div>

              {stockStatus && (
                <span className="text-sm font-medium px-3 py-1.5 border" style={{ color: stockStatus.color, borderColor: stockStatus.color, borderRadius: "5px", backgroundColor: `${stockStatus.color}10` }}>
                  {stockStatus.message}
                </span>
              )}
            </div>
            {isTubeVariant && (
              <p className="text-sm m-0" style={{ color: "#6b7280" }} data-testid="tube-stick-note">
                {sticksLabel(tubeDraft === null ? quantity : roundUpToSticks(parseInt(tubeDraft, 10)))}. Sold in 20 ft sticks; cut-to-length by quote.
              </p>
            )}
            {isTubeVariant && tubeNote && (
              <p className="text-sm m-0" style={{ color: "#d97706" }} role="status">
                {tubeNote}
              </p>
            )}
          </div>
        )}

        {/* Buttons */}
        {isQuoteOnly ? (
          /* ── Quote-only layout ── */
          <div className="flex flex-col gap-y-3">
            {/* Informational notice */}
            <div
              className="flex items-start gap-2.5 px-3 py-2.5 text-sm"
              style={{ backgroundColor: "rgba(227,0,15,0.05)", border: "1px solid rgba(227,0,15,0.15)", borderRadius: "5px", color: "#374151" }}
            >
              <svg className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: "#E3000F" }} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
              </svg>
              <span>
                {hasNoPrice && !requiresQuote
                  ? "Quote only — priced per order. Request a quote and we'll get back to you within 1 business day."
                  : "This product is available by quote only. Request a quote and we'll get back to you within 1 business day."}
              </span>
            </div>

            {/* Full-width Request a quote CTA → contact page */}
            <Link
              href={quoteHref}
              className="w-full h-12 flex items-center justify-center gap-2 text-sm font-semibold text-white transition-all duration-200"
              style={{ backgroundColor: "#E3000F", borderRadius: "5px" }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.backgroundColor = "#c0000d" }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.backgroundColor = "#E3000F" }}
              onClick={() => trackQuote("product_page")}
              data-testid="request-quote-link"
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
              </svg>
              Request a quote
            </Link>
            {isTube && (
              <p className="text-sm text-center m-0" style={{ color: "#6b7280" }}>
                <Link
                  href={`/${countryCode}${STAINLESS_TUBE_PAGE_PATH}`}
                  className="underline transition-colors duration-150 hover:text-gray-900"
                  data-testid="stainless-tube-page-link"
                >
                  See every tube size, alloy and wall
                </Link>
              </p>
            )}
            <p className="text-sm text-center m-0" style={{ color: "#9ca3af" }}>
              Have a company account?{" "}
              <Link
                href={`/${countryCode}/account`}
                className="underline transition-colors duration-150 hover:text-gray-600"
              >
                Sign in to quote instantly.
              </Link>
            </p>
          </div>
        ) : (
          /* ── Normal layout ── */
          <div className="flex flex-col gap-y-3">
            {/* Out of stock: a way to ask, never a dead disabled button */}
            {outOfStock ? (
              <>
                <p className="text-sm m-0" style={{ color: "#374151" }} data-testid="out-of-stock-note">
                  <strong className="font-medium" style={{ color: "#dc2626" }}>Out of stock online.</strong>{" "}
                  Ask us for the lead time. We reply within 1 business day.
                </p>
                <Link
                  href={availabilityHref}
                  className="w-full h-12 flex items-center justify-center gap-2 text-sm font-semibold text-white transition-all duration-200"
                  style={{ backgroundColor: "#E3000F", borderRadius: "5px" }}
                  onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.backgroundColor = "#c0000d" }}
                  onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.backgroundColor = "#E3000F" }}
                  onClick={() => trackQuote("product_page", "availability")}
                  data-testid="ask-availability-link"
                >
                  Ask about availability
                </Link>
              </>
            ) : (
            <button
                onClick={handleAddToCart}
                disabled={!inStock || !selectedVariant || !!disabled || isAdding}
                className="w-full h-12 flex items-center justify-center gap-2 text-sm font-semibold text-white transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                style={{ backgroundColor: "#E3000F", borderRadius: "5px" }}
                onMouseEnter={(e) => { if (!isAdding) (e.currentTarget as HTMLElement).style.backgroundColor = "#c0000d" }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.backgroundColor = "#E3000F" }}
                data-testid="add-product-button"
              >
                {isAdding ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    {!selectedVariant ? "Select options" : !inStock ? "Out of stock" : "Add To Cart"}
                    {selectedVariant && inStock && (
                      <span className="flex items-center justify-center w-5 h-5" style={{ backgroundColor: "rgba(0,0,0,0.15)", borderRadius: "4px" }}>
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                        </svg>
                      </span>
                    )}
                  </>
                )}
            </button>
            )}

            {/* Quote path for buyers who don't buy by card: part number travels to the contact form */}
            <Link
              href={quoteHref}
              className="w-full h-11 flex items-center justify-center gap-2 text-sm font-semibold transition-colors duration-150 hover:bg-gray-50"
              style={{ color: "#111111", border: "1px solid #d1d5db", borderRadius: "5px" }}
              onClick={() => trackQuote("product_page")}
              data-testid="request-quote-link"
            >
              Request a quote for this part
            </Link>

            <p className="text-sm text-center" style={{ color: "#9ca3af" }}>
              Need 10+ units?{" "}
              <button
                onClick={() => setBulkModalOpen(true)}
                className="underline transition-colors duration-150 hover:text-gray-600"
              >
                Request bulk pricing
              </button>
            </p>
          </div>
        )}

        {/* Trust badges — only for normal in-stock products */}
        {selectedVariant && inStock && !isQuoteOnly && (
          <div className="flex flex-col gap-y-2 pt-2 border-t border-gray-100">
            <div className="flex items-center gap-x-2.5">
              <div className="w-6 h-6 flex items-center justify-center flex-shrink-0" style={{ backgroundColor: "rgba(227,0,15,0.08)", borderRadius: "4px" }}>
                <svg className="w-3.5 h-3.5" style={{ color: "#E3000F" }} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 18.75a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 01-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 00-3.213-9.193 2.056 2.056 0 00-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 00-10.026 0 1.106 1.106 0 00-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12" />
                </svg>
              </div>
              {isTubeVariant ? (
                <span className="text-sm" style={{ color: "#374151" }}>
                  <strong className="font-medium">Ships freight</strong>{" "}
                  <span className="text-xs" style={{ color: "#6b7280" }}>(tube is not eligible for free parcel shipping)</span>
                </span>
              ) : (
                <span className="text-sm" style={{ color: "#374151" }}>
                  <strong className="font-medium">Free parcel shipping</strong> on orders over $100{" "}
                  <span className="text-xs" style={{ color: "#6b7280" }}>(up to 120 lbs; freight quoted)</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-x-2.5">
              <div className="w-6 h-6 flex items-center justify-center flex-shrink-0" style={{ backgroundColor: "rgba(227,0,15,0.08)", borderRadius: "4px" }}>
                <svg className="w-3.5 h-3.5" style={{ color: "#E3000F" }} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 9v7.5" />
                </svg>
              </div>
              <span className="text-sm" style={{ color: "#374151" }}>
                Usually ships within <strong className="font-medium">1–2 business days</strong>
              </span>
            </div>
          </div>
        )}

        <MobileActions
          product={product}
          variant={selectedVariant}
          options={options}
          updateOptions={setOptionValue}
          inStock={inStock}
          handleAddToCart={handleAddToCart}
          isAdding={isAdding}
          show={!inView}
          optionsDisabled={!!disabled || isAdding}
          isQuoteOnly={isQuoteOnly}
          quoteHref={quoteHref}
          availabilityHref={outOfStock ? availabilityHref : undefined}
          onQuoteClick={(intent) => trackQuote("sticky_bar", intent)}
          countryCode={countryCode}
        />
      </div>
    </>
  )
}
