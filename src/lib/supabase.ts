import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://tvjetjqxywwsostrfcix.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_6u_KKtn-SycwuhikhozmKQ_upmOlRgn";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

/* ── Profiles (uses auth_user_id as the auth/users UUID link) ── */
export async function ensureMyProfile() {
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user?.id) throw new Error("No authenticated user found.");

  // Check whether a profile already exists for this auth UUID
  const { data: existing, error: existingError } = await supabase
    .from("profiles")
    .select("id, auth_user_id, username, gems, created_at")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (existingError) throw existingError;
  if (existing) return existing;

  const username = user.user_metadata?.full_name || user.email?.split("@")[0] || "User";

  const payload = {
    auth_user_id: user.id,
    username,
    gems: 0,
  };

  const { data, error } = await supabase
    .from("profiles")
    .insert(payload)
    .select("id, auth_user_id, username, gems, created_at")
    .single();

  if (error) throw error;
  return data;
}

export async function getMyProfile() {
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user?.id) throw new Error("No authenticated user found.");

  const { data, error } = await supabase
    .from("profiles")
    .select("id, auth_user_id, username, gems, created_at")
    .eq("auth_user_id", user.id)
    .single();

  if (error) throw error;
  return data;
}

export async function getProfilesForAuthUserIds(userIds: string[]) {
  if (userIds.length === 0) return {} as Record<string, { username: string }>;

  const { data, error } = await supabase
    .from("profiles")
    .select("auth_user_id, username")
    .in("auth_user_id", userIds);

  if (error) throw error;

  const map: Record<string, { username: string }> = {};
  for (const row of data || []) {
    map[row.auth_user_id] = { username: row.username || "User" };
  }
  return map;
}

export async function updateProfileGemsByAuthUserId(authUserId: string, nextGems: number) {
  const { data, error } = await supabase
    .from("profiles")
    .update({ gems: nextGems })
    .eq("auth_user_id", authUserId)
    .select("id, auth_user_id, username, gems")
    .single();

  if (error) throw error;
  return data;
}

/* ── Auth ── */
export async function signInWithGoogle() {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin, skipBrowserRedirect: false },
  });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/* ── Mega Quests ── */
export async function submitMegaQuest(tiktokUrl: string) {
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user?.id) {
    throw new Error("No authenticated user found for mega quest submission.");
  }

  // Only check pending submissions for the current authenticated user
  const { data: existing, error: existingError } = await supabase
    .from("mega_quests")
    .select("id")
    .eq("user_id", user.id)
    .eq("status", "pending")
    .limit(1);

  if (existingError) throw existingError;
  if (existing && existing.length > 0) {
    throw new Error("You already have a pending submission. Wait for it to be reviewed.");
  }

  const payload = {
    user_id: user.id,
    tiktok_url: tiktokUrl,
    status: "pending",
  };

  console.log("Data being sent:", payload);

  const { data, error } = await supabase
    .from("mega_quests")
    .insert(payload)
    .select("id, user_id, tiktok_url, status, decline_reason, submitted_at, reviewed_at, timeout_until")
    .single();

  if (error) throw error;

  return {
    ...data,
    link: data.tiktok_url,
  };
}

export async function getMySubmissions() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) return [];

  const { data, error } = await supabase
    .from("mega_quests")
    .select("id, user_id, tiktok_url, status, decline_reason, submitted_at, reviewed_at, timeout_until")
    .eq("user_id", user.id)
    .order("submitted_at", { ascending: false });

  if (error) throw error;

  return (data || []).map((row) => ({
    ...row,
    link: row.tiktok_url,
  }));
}

export async function getAllSubmissions() {
  const { data, error } = await supabase
    .from("mega_quests")
    .select("id, user_id, tiktok_url, status, decline_reason, submitted_at, reviewed_at, timeout_until")
    .order("submitted_at", { ascending: false });

  if (error) throw error;

  return (data || []).map((row) => ({
    ...row,
    link: row.tiktok_url,
  }));
}

/* ── Admin actions (using exact schema) ── */
export async function adminAcceptSubmission(submissionId: string, userId: string) {
  const now = new Date().toISOString();
  const warnings: string[] = [];

  // Step 1: update quest status (critical)
  const { data: updatedRow, error: subErr } = await supabase
    .from("mega_quests")
    .update({ status: "accepted", reviewed_at: now })
    .eq("id", submissionId)
    .select("id, status, reviewed_at")
    .single();

  if (subErr) {
    console.error("Accept step 1 (quest update) failed:", subErr);
    throw new Error(subErr.message || "Quest update failed.");
  }

  console.log("Accept step 1 succeeded:", updatedRow);

  // Step 2: increment gems in profiles via auth_user_id
  try {
    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("gems")
      .eq("auth_user_id", userId)
      .single();

    if (profileErr) throw profileErr;
    const currentGems = typeof profile?.gems === "number" ? profile.gems : 0;
    await updateProfileGemsByAuthUserId(userId, currentGems + 200);
  } catch (e) {
    console.error("Accept step 2 (profiles.gems via auth_user_id) failed:", e);
    warnings.push("quest marked accepted, but profile gems update failed");
  }

  // Step 3: ledger entry
  try {
    await supabase
      .from("gem_transactions")
      .insert({ user_id: userId, amount: 200, reason: "Mega Quest Approval" });
  } catch (e) {
    console.error("Accept step 3 (gem_transactions) failed:", e);
    warnings.push("quest accepted, but gem transaction log failed");
  }

  // Step 4: notification
  try {
    await supabase
      .from("notifications")
      .insert({ user_id: userId, message: "Your TikTok was approved. 200 Gems have been credited.", is_read: false });
  } catch (e) {
    console.error("Accept step 4 (notifications) failed:", e);
    warnings.push("quest accepted, but user notification failed");
  }

  return { ok: true, warnings };
}

export async function adminDeclineSubmission(submissionId: string, userId: string) {
  const now = new Date().toISOString();
  const declineReason = "Your submission did not meet the requirements. You can retry in 8 hours.";
  const warnings: string[] = [];

  const { data: updatedRow, error: subErr } = await supabase
    .from("mega_quests")
    .update({ status: "declined", decline_reason: declineReason, reviewed_at: now })
    .eq("id", submissionId)
    .select("id, status, reviewed_at")
    .single();
  if (subErr) {
    console.error("Decline step 1 (quest update) failed:", subErr);
    throw new Error(subErr.message || "Quest decline failed.");
  }

  console.log("Decline step 1 succeeded:", updatedRow);

  try {
    await supabase
      .from("notifications")
      .insert({ user_id: userId, message: declineReason, is_read: false });
  } catch (e) {
    console.error("Decline step 2 (notifications) failed:", e);
    warnings.push("quest declined, but notification failed");
  }

  return { ok: true, warnings };
}

export async function adminTimeoutSubmission(submissionId: string, userId: string, hours: number, reason: string) {
  const now = new Date().toISOString();
  const timeoutUntil = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  const msg = `Declined for ${hours}h. Reason: "${reason}". Contact support@alphagems.dev if this is an error.`;
  const warnings: string[] = [];

  const { data: updatedRow, error: subErr } = await supabase
    .from("mega_quests")
    .update({ status: "timed_out", decline_reason: msg, timeout_until: timeoutUntil, reviewed_at: now })
    .eq("id", submissionId)
    .select("id, status, reviewed_at")
    .single();
  if (subErr) {
    console.error("Timeout step 1 (quest update) failed:", subErr);
    throw new Error(subErr.message || "Quest timeout failed.");
  }

  console.log("Timeout step 1 succeeded:", updatedRow);

  try {
    await supabase
      .from("notifications")
      .insert({ user_id: userId, message: msg, is_read: false });
  } catch (e) {
    console.error("Timeout step 2 (notifications) failed:", e);
    warnings.push("quest timed out, but notification failed");
  }

  return { ok: true, warnings };
}

/* ── Gem Transactions ── */
export async function getMyTransactions() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) return [];

  const { data, error } = await supabase
    .from("gem_transactions")
    .select("id, user_id, amount, reason, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) throw error;
  return data || [];
}

export async function getMyGemBalanceFromTransactions() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) return 0;

  const { data, error } = await supabase
    .from("gem_transactions")
    .select("amount")
    .eq("user_id", user.id);

  if (error) throw error;
  return (data || []).reduce((sum, tx) => sum + (tx.amount || 0), 0);
}

/* ── Notifications ── */
export async function getMyNotifications() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) return [];

  const { data, error } = await supabase
    .from("notifications")
    .select("id, user_id, message, is_read, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) throw error;
  return data || [];
}

export async function markAllNotificationsRead() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) return;

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("user_id", user.id)
    .eq("is_read", false);

  if (error) throw error;
}

export async function getUnreadNotifCount() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.id) return 0;

  const { count, error } = await supabase
    .from("notifications")
    .select("*", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("is_read", false);

  if (error) return 0;
  return count || 0;
}

/* ── Stats ── */
export async function getTotalGemsDistributed() {
  const { data, error } = await supabase
    .from("gem_transactions")
    .select("amount")
    .gt("amount", 0);
  if (error) return 0;
  return (data || []).reduce((sum: number, t: { amount: number }) => sum + (t.amount || 0), 0);
}
