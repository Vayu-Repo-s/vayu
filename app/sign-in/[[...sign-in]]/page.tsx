import type { Metadata } from "next";
import { VayuAuthEntry } from "@/components/VayuAuthEntry";

export const metadata: Metadata = { title: "Sign in to Vayu" };

export default function SignInPage() {
  return <VayuAuthEntry mode="sign-in" />;
}
