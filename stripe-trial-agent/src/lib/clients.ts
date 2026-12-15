import { Resend } from "resend";
import Stripe from "stripe";

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "");
export const resend = new Resend(process.env.RESEND_API_KEY ?? "");
