import crypto from "node:crypto"
import { defineMiddlewares, validateAndTransformQuery } from "@medusajs/framework/http"
import {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
  validateAndTransformBody,
} from "@medusajs/framework"
import { z } from "zod"
import { InventorySync } from "./webhooks/inventory-sync/validators"
import { stripMaxQuantityForAcross } from "../utils/promotion-max-quantity"
import { ContactFormSchema } from "./store/contact/validators"
import { CreateOrderDocumentsSchema } from "./admin/order-documents/validators"
import { webhookMiddlewares } from "./webhooks/quickbooks-inventory/middlewares"
import { companyMiddlewares } from "./store/companies/middlewares"
import { adminCompanyMiddlewares } from "./admin/companies/middlewares"
import { orderFormMiddlewares } from "./store/order-form/middlewares"
import { storeQuotesMiddlewares } from "./store/quotes/middlewares"
import { adminQuotesMiddlewares } from "./admin/quotes/middlewares"
import { storeApprovalsMiddlewares } from "./store/approvals/middlewares"
import { adminApprovalsMiddlewares } from "./admin/approvals/middlewares"
import { adminOrdersMiddlewares } from "./admin/orders/middlewares"
import { storeBuildMiddlewares } from "./store/build/middlewares"
import { adminBuildConfigurationsMiddlewares } from "./admin/build-configurations/middlewares"
import { storeCadRequestsMiddlewares } from "./store/cad-requests/middlewares"
import { adminCadRequestsMiddlewares } from "./admin/cad-requests/middlewares"
import {
  honeypot,
  rateLimit,
  requireStorefront,
  requireTurnstile,
} from "./middlewares/abuse-guard"

// Constant-time compare so the token check doesn't leak length/contents.
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return crypto.timingSafeEqual(ab, bb)
}

// Shared-secret gate for the inventory sync webhook. The QuickBooks Desktop VM
// posts the same payload it sends Sanitube, with `Authorization: Bearer <token>`
// compared against CARDINAL_INVENTORY_SYNC_TOKEN. This route is outside /admin
// and /store, so this check is the only gate and must run before the validator.
function authenticateInventorySync(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const expected = process.env.CARDINAL_INVENTORY_SYNC_TOKEN
  if (!expected) {
    res.status(503).json({ ok: false, message: "Inventory sync is not configured." })
    return
  }
  const header = req.headers.authorization || ""
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : ""
  if (!token || !safeEqual(token, expected)) {
    res.status(401).json({ ok: false, message: "Unauthorized." })
    return
  }
  next()
}

// Works around an admin form bug; see utils/promotion-max-quantity.ts. Cleans
// both the raw and the validated body, since Medusa's own validator for this
// route may already have run.
function dropStrayPromotionMaxQuantity(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  stripMaxQuantityForAcross(req.body)
  stripMaxQuantityForAcross((req as any).validatedBody)
  next()
}

export default defineMiddlewares({
  routes: [
    {
      matcher: "/admin/promotions",
      methods: ["POST"],
      middlewares: [dropStrayPromotionMaxQuantity],
    },
    ...webhookMiddlewares,
    ...companyMiddlewares,
    ...adminCompanyMiddlewares,
    ...orderFormMiddlewares,
    ...storeQuotesMiddlewares,
    ...adminQuotesMiddlewares,
    ...storeApprovalsMiddlewares,
    ...adminApprovalsMiddlewares,
    ...adminOrdersMiddlewares,
    ...storeBuildMiddlewares,
    ...adminBuildConfigurationsMiddlewares,
    // CAD Requests (Cardinal Builder plan B7): bot protection + validators.
    ...storeCadRequestsMiddlewares,
    ...adminCadRequestsMiddlewares,
    {
      matcher: "/product-feed",
      methods: ["GET"],
      middlewares: [
        validateAndTransformQuery(z.object({
          currency_code: z.string(),
          country_code: z.string(),
        }), {}),
      ],
    },
    {
      matcher: "/webhooks/inventory-sync",
      methods: ["POST"],
      middlewares: [authenticateInventorySync, validateAndTransformBody(InventorySync)],
    },
    {
      // Public contact / RFQ / bulk-pricing endpoint. Route-folder middleware.ts
      // files are NOT auto-loaded by Medusa v2, so the validator must be wired
      // here — otherwise req.validatedBody is always undefined and the endpoint
      // accepts arbitrary unvalidated input.
      matcher: "/store/contact",
      methods: ["POST"],
      // Attachments arrive base64-encoded in the JSON body (10MB raw cap in
      // the validator), so the default body size limit is far too small.
      bodyParser: { sizeLimit: "20mb" },
      // Bot protection runs BEFORE validation: limit, then the trap
      // (calm 200, nothing sent), then the Turnstile challenge.
      middlewares: [
        rateLimit("contact"),
        honeypot,
        requireTurnstile,
        validateAndTransformBody(ContactFormSchema),
      ],
    },
    {
      // Core Medusa route. Signup is storefront-only and challenged: the
      // publishable key is public, so without this a script can register
      // accounts straight against the backend.
      matcher: "/auth/customer/emailpass/register",
      methods: ["POST"],
      middlewares: [requireStorefront, rateLimit("register"), requireTurnstile],
    },
    {
      // Core Medusa route: the second step of signup.
      matcher: "/store/customers",
      methods: ["POST"],
      middlewares: [requireStorefront],
    },
    {
      // Core Medusa route: password guessing.
      matcher: "/auth/customer/emailpass",
      methods: ["POST"],
      middlewares: [rateLimit("login")],
    },
    {
      // Authenticated admin tool: one payload → packing slip + PO PDFs + Stripe
      // invoice. /admin/* is already auth-gated; this just validates the body.
      matcher: "/admin/order-documents",
      methods: ["POST"],
      middlewares: [validateAndTransformBody(CreateOrderDocumentsSchema)],
    },
  ],
})
