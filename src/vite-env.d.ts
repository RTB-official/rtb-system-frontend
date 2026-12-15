/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_ANON_KEY: string
  /** 파일 Worker 주소. 비우면 모든 버킷이 Supabase Storage 를 쓴다 */
  readonly VITE_FILE_STORAGE_URL?: string
  /** R2 로 옮긴 버킷 이름, 쉼표 목록 */
  readonly VITE_FILE_STORAGE_BUCKETS?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

