import { stripMaxQuantityForAcross } from "../promotion-max-quantity"

describe("stripMaxQuantityForAcross", () => {
  it("drops max_quantity from an order-level (across) promotion", () => {
    const body = {
      code: "X",
      application_method: { allocation: "across", target_type: "order", max_quantity: 1, value: 20 },
    }
    expect(stripMaxQuantityForAcross(body).application_method).toEqual({
      allocation: "across",
      target_type: "order",
      value: 20,
    })
  })

  it("keeps max_quantity on a per-item (each) promotion", () => {
    const body = { application_method: { allocation: "each", max_quantity: 3 } }
    expect(stripMaxQuantityForAcross(body).application_method.max_quantity).toBe(3)
  })

  it("leaves bodies without an application method or allocation alone", () => {
    expect(stripMaxQuantityForAcross({ code: "X" })).toEqual({ code: "X" })
    expect(stripMaxQuantityForAcross({ application_method: { max_quantity: 2 } })).toEqual({
      application_method: { max_quantity: 2 },
    })
    expect(stripMaxQuantityForAcross(undefined)).toBeUndefined()
  })
})
