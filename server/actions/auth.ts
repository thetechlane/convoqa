"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { friendlyAuthError, isGenericAuthError } from "@/lib/auth/messages";
import { resolveAppUrl, safeNextPath, safeSignOutPath } from "@/lib/auth/paths";
import { clearActiveWorkspaceId } from "@/lib/workspace/cookie";
import { captureException } from "@/lib/observability/errors";
import { createClient } from "@/lib/supabase/server";
import { loginSchema, signupSchema } from "@/lib/validators/auth";
import { flattenError } from "zod";

export type AuthFormState = {
  error?: string;
  fieldErrors?: {
    email?: string[];
    password?: string[];
  };
  message?: string;
};

async function appUrl() {
  const headerStore = await headers();
  return resolveAppUrl(
    process.env.NEXT_PUBLIC_APP_URL,
    headerStore.get("origin"),
  );
}

export async function signUp(
  _state: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = signupSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { fieldErrors: flattenError(parsed.error).fieldErrors };
  }

  const next = safeNextPath(String(formData.get("next") ?? ""), "/onboarding");
  const supabase = await createClient();
  const origin = await appUrl();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  });

  if (error) {
    if (isGenericAuthError(error.message)) {
      captureException(error, { action: "sign-up" });
    }
    return { error: friendlyAuthError(error.message) };
  }

  if (data.user && (data.user.identities?.length ?? 0) === 0) {
    return {
      error: "An account with this email already exists. Sign in instead.",
    };
  }

  if (!data.session) {
    return {
      message: `Check ${parsed.data.email} for a confirmation link, then sign in.`,
    };
  }

  redirect(next);
}

export async function signIn(
  _state: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { fieldErrors: flattenError(parsed.error).fieldErrors };
  }

  const next = safeNextPath(String(formData.get("next") ?? ""));
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    if (isGenericAuthError(error.message)) {
      captureException(error, { action: "sign-in" });
    }
    return { error: friendlyAuthError(error.message) };
  }

  redirect(next);
}

export async function signOut(formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut();
  if (error) captureException(error, { action: "sign-out" });
  await clearActiveWorkspaceId();
  redirect(safeSignOutPath(String(formData.get("next") ?? "")));
}
