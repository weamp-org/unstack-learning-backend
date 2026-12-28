export interface ClerkUserProfileSource {
  fullName?: string | null;
  username?: string | null;
  primaryEmailAddress?: { emailAddress: string } | null;
  emailAddresses?: Array<{ emailAddress: string }> | null;
  imageUrl?: string | null;
}

export class MissingEmailError extends Error {}

/**
 * Maps the Clerk profile fields stored locally. Shared by the webhook
 * handlers and the auth guard so both write paths stay in sync.
 */
export function resolveClerkProfile(
  userClerkId: string,
  clerkUser: ClerkUserProfileSource,
) {
  const name = clerkUser.fullName ?? clerkUser.username ?? 'Anonymous';
  const email =
    clerkUser.primaryEmailAddress?.emailAddress ??
    clerkUser.emailAddresses?.[0]?.emailAddress;

  if (!email) {
    throw new MissingEmailError(
      `Clerk user ${userClerkId} is missing an email address`,
    );
  }

  // Clerk always serves an image URL (a generated avatar when the user
  // hasn't uploaded one); null only if the SDK ever omits it.
  const imageUrl = clerkUser.imageUrl ?? null;

  return { name, email, imageUrl };
}
