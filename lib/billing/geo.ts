/** India defaults to INR. Every other country, and a missing header, defaults to USD. */
export function defaultBillingCurrency(country: string | null | undefined): "usd" | "inr" {
  return country?.trim().toUpperCase() === "IN" ? "inr" : "usd";
}

/** Geo picks the currency provider. PayPal stays an explicit USD choice. */
export function defaultBillingProvider(country: string | null | undefined): "stripe" | "razorpay" {
  return defaultBillingCurrency(country) === "inr" ? "razorpay" : "stripe";
}
