import type { Metadata } from "next";
import { VayuAuthEntry } from "@/components/VayuAuthEntry";

export const metadata: Metadata = { title: "Create your Vayu account" };

export default function SignUpPage() {
  return <VayuAuthEntry mode="sign-up" />;
}
