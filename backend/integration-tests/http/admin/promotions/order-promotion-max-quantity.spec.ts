import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { adminHeaders, createAdminUser } from "../../../utils/admin";
import { TEST_JWT_SECRET } from "../../../utils/customer-auth";

jest.setTimeout(120 * 1000);

/*
  The Medusa 2.8.8 admin create-promotion form can send a leftover
  max_quantity on an order-level promotion; the promotion module rejects
  it ("max_quantity is not allowed to be set for allocation (across)").
  A middleware on POST /admin/promotions drops the field for "across".
*/
medusaIntegrationTestRunner({
  inApp: true,
  env: { JWT_SECRET: TEST_JWT_SECRET },
  testSuite: ({ api, getContainer }) => {
    const create = (code: string, application_method: Record<string, unknown>) =>
      api
        .post(
          "/admin/promotions",
          {
            code,
            type: "standard",
            status: "draft",
            is_automatic: false,
            application_method: {
              type: "percentage",
              value: 20,
              currency_code: "usd",
              ...application_method,
            },
          },
          adminHeaders
        )
        .catch((e) => e.response);

    beforeEach(async () => {
      await createAdminUser(adminHeaders, getContainer());
    });

    it("creates an order-level promotion even when the form sends max_quantity", async () => {
      const res = await create("ORDERLEVEL", {
        allocation: "across",
        target_type: "order",
        max_quantity: 1,
      });

      expect(res.status).toEqual(200);
      expect(res.data.promotion.application_method.max_quantity).toBeNull();
    });

    it("keeps max_quantity on a per-item promotion", async () => {
      const res = await create("PERITEM", {
        allocation: "each",
        target_type: "items",
        max_quantity: 3,
      });

      expect(res.status).toEqual(200);
      expect(res.data.promotion.application_method.max_quantity).toEqual(3);
    });
  },
});
