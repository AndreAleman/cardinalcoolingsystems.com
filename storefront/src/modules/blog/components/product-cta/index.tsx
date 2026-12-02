"use client"

import Link from "next/link"
import { captureEvent } from "@lib/util/posthog"
import type { BlogCatalogTarget } from "@lib/util/blog-catalog-target"

/*
  The step from a blog post into the catalog. Every post ends with one
  (variant "end"); long posts also get a one-line link mid-article
  (variant "inline"). Clicks fire `blog_product_cta_clicked` with
  post_title and destination_category.
*/

export default function BlogProductCta({
  countryCode,
  postTitle,
  target,
  variant,
}: {
  countryCode: string
  postTitle: string
  target: BlogCatalogTarget
  variant: "inline" | "end"
}) {
  const href = target.handle
    ? `/${countryCode}/categories/${target.handle}`
    : `/${countryCode}/store`
  const track = () =>
    captureEvent("blog_product_cta_clicked", {
      post_title: postTitle,
      destination_category: target.handle ?? "store",
      placement: variant,
    })

  if (variant === "inline") {
    return (
      <p
        className="my-8 px-4 py-3 text-gray-700"
        style={{ backgroundColor: "#fafafa", borderLeft: "3px solid #E3000F" }}
        data-testid="blog-product-cta-inline"
      >
        Looking for {target.label}?{" "}
        <Link href={href} onClick={track} className="font-semibold underline" style={{ color: "#B4000C" }}>
          Browse our catalog →
        </Link>
      </p>
    )
  }

  return (
    <div
      className="mt-4 p-6 lg:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5"
      style={{ backgroundColor: "#fafafa", border: "1px solid #f0f0f0", borderRadius: "5px" }}
      data-testid="blog-product-cta-end"
    >
      <div>
        <p className="text-lg font-semibold text-gray-900 m-0">Need {target.label}?</p>
        <p className="text-sm text-gray-600 m-0 mt-1">
          See sizes, alloys and prices in the catalog, or send us your parts list for a quote.
        </p>
      </div>
      <div className="flex flex-wrap gap-3 flex-shrink-0">
        <Link
          href={href}
          onClick={track}
          className="h-11 px-5 flex items-center justify-center text-sm font-semibold text-white"
          style={{ backgroundColor: "#E3000F", borderRadius: "5px" }}
        >
          Browse the catalog
        </Link>
        <Link
          href={`/${countryCode}/contact`}
          className="h-11 px-5 flex items-center justify-center text-sm font-semibold"
          style={{ color: "#111111", border: "1px solid #d1d5db", borderRadius: "5px" }}
        >
          Request a quote
        </Link>
      </div>
    </div>
  )
}
