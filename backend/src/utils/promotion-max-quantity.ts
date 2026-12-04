// The Medusa admin (2.8.8) "create promotion" form can submit a leftover
// `application_method.max_quantity` on an order-level promotion (allocation
// "across"): switching between the two order templates resets the hidden field
// to 1 without clearing it again. The promotion module then rejects the request
// with "max_quantity is not allowed to be set for allocation (across)".
// max_quantity has no meaning for "across", so drop it before it gets there.
export function stripMaxQuantityForAcross<T>(body: T): T {
  const method = (body as any)?.application_method
  if (method && typeof method === "object" && method.allocation === "across") {
    delete method.max_quantity
  }
  return body
}
