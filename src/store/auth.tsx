// src/store/auth.tsx
import { createContext, useContext, useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase"; // ✅ @/lib/supabase → 상대경로
import { clearMaterialStatusCache } from "../pages/Materials/materialStatusCache";

// ✅ 로그인 전 username 조회용 (auth/session lock 분리)
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

const supabasePublic = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    // ✅ 메인 supabase 클라이언트와 lock/storageKey 충돌 방지
    storageKey: "sb-public-auth-token",
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 로그인 전: 아이디로 로그인용 이메일 하나만 받는다 (DB 함수 get_login_email).
 * 로그인 안 한 사람은 profiles 표를 읽을 수 없다 (2026-12-16 막음).
 */
async function lookupLoginEmail(username: string): Promise<{ email: string | null; error: unknown }> {
  const { data, error } = await supabasePublic.rpc("get_login_email", { p_username: username });
  if (error) return { email: null, error };
  return { email: typeof data === "string" && data ? data : null, error: null };
}

type Profile = {
  id: string;
  email: string | null;
  username: string | null;
  name: string | null;
  role: "admin" | "staff" | string | null;
  position: string | null;
  department: string | null;
};

type AuthContextValue = {
  loading: boolean;
  loadingProfile: boolean;
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  /** 로그인은 됐는데 내 정보를 못 읽었다 */
  profileFailed: boolean;
  retryProfile: () => void;
  signInWithEmail: (email: string, password: string) => Promise<{ ok: boolean; message?: string; role?: string }>;
  signInWithUsername: (username: string, password: string) => Promise<{ ok: boolean; message?: string; role?: string }>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);

  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileFailed, setProfileFailed] = useState(false);

  const applyProfile = useCallback((data: any): Profile => {
    const nextProfile: Profile = {
      id: data.id,
      email: data.email ?? null,
      username: data.username ?? null,
      name: data.name ?? null,
      role: data.role ?? null,
      position: data.position ?? null,
      department: data.department ?? null,
    };

    setProfile(nextProfile);
    setProfileFailed(false);
    localStorage.setItem("profile_role", nextProfile.role ?? "");
    localStorage.setItem("profile_position", nextProfile.position ?? "");

    return nextProfile;
  }, []);

  const loadProfile = useCallback(async (userId: string) => {
    setLoadingProfile(true);
    setProfileFailed(false);
    try {
      let data: any = null;
      let error: any = null;

      // 라이브러리도 스스로 7초쯤 다시 시도한다. 여기서까지 겹치면 실패를 알리는 데 30초가 걸려서,
      // 앞의 세 번은 바로바로 다시 읽고(retry(false)) 마지막 한 번만 길게 기다린다
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const res = await supabase
            .from("profiles")
            .select("id, email, username, name, role, position, department")
            .eq("id", userId)
            .maybeSingle()
            .retry(false);

          data = res.data;
          error = res.error;

          if (!error && data) break;
        } catch (e: any) {
          error = e;
        }

        if (attempt < 2) {
          await sleep(250 * (attempt + 1));
        }
      }


      if (error || !data) {
        console.error("profiles 조회 실패:", error);

        // 세션 저장소 전환/토큰 갱신 직후 잠깐 못 읽는 경우가 있어 조금 기다렸다 한 번 더 읽는다.
        // (예전에는 로그인 안 한 상태의 공개 조회로 대신 읽었지만, 그 공개 조회는 막았다.)
        await sleep(800);
        const { data: retryProfile, error: retryError } = await supabase
          .from("profiles")
          .select("id, email, username, name, role, position, department")
          .eq("id", userId)
          .maybeSingle();

        if (retryProfile && !retryError) {
          return applyProfile(retryProfile);
        }

        console.error("profiles 다시 읽기 실패:", retryError);
        setProfile(null);
        setProfileFailed(true);
        return null;
      }

      return applyProfile(data);
    } catch (e) {
      console.error("profiles 조회 중 오류:", e);
      setProfile(null);
      setProfileFailed(true);
      return null;
    } finally {
      setLoadingProfile(false);
    }
  }, [applyProfile]);


  useEffect(() => {
    let mounted = true;



    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!mounted) return;

      const nextSession = newSession ?? null;
      setSession(nextSession);

      if (!nextSession?.user?.id) {
        setProfile(null);
      }
      if (event === "SIGNED_OUT") {
        // 이 브라우저에 남겨 둔 재고 현황 목록을 지운다
        clearMaterialStatusCache();
      }

      // ✅ INITIAL_SESSION 포함해서 여기서 로딩 종료
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "TOKEN_REFRESHED") {
        setLoading(false);
      }
    });


    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) return;

    // ✅ session 생겼을 때 딱 1번 profile 로드 (중복 호출 방지)
    void loadProfile(userId);
  }, [loadProfile, session?.user?.id]);

  const userId = session?.user?.id;
  const retryProfile = useCallback(() => {
    if (userId) void loadProfile(userId);
  }, [loadProfile, userId]);

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      loadingProfile,
      session,
      user: session?.user ?? null,
      profile,
      profileFailed,
      retryProfile,

      async signInWithEmail(email, password) {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) return { ok: false, message: error.message };

        const userId = data.user?.id;
        if (!userId) return { ok: false, message: "사용자 정보를 확인할 수 없습니다." };

        const p = await loadProfile(userId);
        if (!p) {
          return { ok: false, message: "프로필 정보를 불러오지 못했습니다." };
        }

        return { ok: true, role: p.role ?? undefined };
      },

      async signInWithUsername(username, password) {
        const trimmedUsername = username.trim();

        // 아이디로 로그인용 이메일 찾기. 저장된 아이디가 "brian.ko_01b7a9" 처럼 뒤에 꼬리가 붙어 있어도
        // 입력한 "brian.ko" 로 찾는다 (정확히 같은 것 먼저) — DB 함수 get_login_email 이 처리한다.
        let lookup: { email: string | null; error: unknown };
        try {
          lookup = await lookupLoginEmail(trimmedUsername);
        } catch (e: any) {
          // AbortError면 1회 재시도
          if (e?.name !== "AbortError") throw e;
          lookup = await lookupLoginEmail(trimmedUsername);
        }

        if (lookup.error) {
          console.error("username lookup error:", lookup.error);
          return { ok: false, message: "사용자명 조회 중 오류가 발생했습니다." };
        }

        if (!lookup.email) {
          return { ok: false, message: `사용자명 "${trimmedUsername}"을(를) 찾을 수 없습니다. 사용자명을 확인해 주세요.` };
        }

        // 찾은 email로 로그인
        const { data: signInData, error } = await supabase.auth.signInWithPassword({
          email: lookup.email,
          password,
        });

        if (error) {
          // 500 에러인 경우 특별 처리
          if (error.status === 500) {
            return { ok: false, message: "서버 오류가 발생했습니다. Supabase Dashboard의 Logs를 확인해주세요." };
          }

          // 비밀번호 오류인 경우 더 명확한 메시지
          if (error.message.includes("password") || error.message.includes("Invalid login") || error.message.includes("Invalid credentials")) {
            return { ok: false, message: "비밀번호가 올바르지 않습니다." };
          }
          return { ok: false, message: error.message };
        }

        const userId = signInData.user?.id;
        if (!userId) return { ok: false, message: "사용자 정보를 확인할 수 없습니다." };

        const p = await loadProfile(userId);
        if (!p) {
          return { ok: false, message: "프로필 정보를 불러오지 못했습니다." };
        }

        return { ok: true, role: p.role ?? undefined };
      },

      async signOut() {
        localStorage.removeItem("profile_role");
        localStorage.removeItem("profile_position");
        clearMaterialStatusCache();
        setProfile(null);
        await supabase.auth.signOut();
      },
    }),
    [loading, loadingProfile, session, profile, profileFailed, retryProfile, loadProfile, applyProfile]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}