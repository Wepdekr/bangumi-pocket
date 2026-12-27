import { Capacitor, CapacitorHttp } from "@capacitor/core";
import type { User } from "./types";
import { parsePublicComments } from "./public-comments";

const USER_AGENT = "BangumiPocket/0.12.6 (Android; personal unofficial client)";
type CommunityAuthor = Pick<User, "username" | "nickname" | "avatar">;

export type SubjectComment = {
  id: number;
  user: CommunityAuthor;
  type: number;
  rate: number;
  comment: string;
  updatedAt: number;
};
export type SubjectReview = {
  id: number;
  user: CommunityAuthor;
  entry: {
    id: number;
    title: string;
    summary: string;
    replies: number;
    createdAt: number;
  };
};
export type CommunityKind = "comments" | "reviews";
export type CommunityItem = SubjectComment | SubjectReview;
export type CommunityCursor = { offset: number } | { page: number };
export type CommunityPage = {
  data: CommunityItem[];
  total: number | null;
  next?: CommunityCursor;
  source: "api" | "web";
};

export function communityPath(id: number, kind: CommunityKind, page = 1) {
  const path = `/subject/${id}/${kind}`;
  if (page === 1) return path;
  return kind === "comments" ? `${path}?page=${page}` : `${path}/${page}.html`;
}

class CommunityHttpError extends Error {
  constructor(readonly status: number) {
    super(`评论暂时无法读取（${status}），请重试或前往原站。`);
  }
}

export async function communityPage(
  id: number,
  kind: CommunityKind,
  cursor?: CommunityCursor,
): Promise<CommunityPage> {
  if (cursor && "page" in cursor) return publicPage(id, kind, cursor.page);
  try {
    return await apiPage(id, kind, cursor?.offset ?? 0);
  } catch (error) {
    // Keep a single source within a list because the two pagination formats
    // can use a different order or page size.
    if (cursor || (error instanceof CommunityHttpError && error.status < 500))
      throw error;
    try {
      return await publicPage(id, kind, 1);
    } catch {
      throw error;
    }
  }
}

async function publicPage(
  id: number,
  kind: CommunityKind,
  page: number,
): Promise<CommunityPage> {
  const path = communityPath(id, kind, page);
  let html: string;
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.request({
      url: `https://bgm.tv${path}`,
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Cookie: "" },
      responseType: "text",
      disableRedirects: true,
      connectTimeout: 12000,
      readTimeout: 18000,
    });
    if (response.status !== 200 || typeof response.data !== "string")
      throw new Error("原站评论暂时无法读取，请稍后重试。");
    html = response.data;
  } else {
    const response = await fetch(`/public-community${path}`, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok) throw new Error("原站评论暂时无法读取，请稍后重试。");
    html = await response.text();
  }
  const { data, hasNext } = parsePublicComments(html, id, kind, page);
  return {
    data,
    source: "web",
    total: null,
    next: hasNext ? { page: page + 1 } : undefined,
  };
}

async function apiPage(
  id: number,
  kind: CommunityKind,
  offset: number,
): Promise<CommunityPage> {
  const path = `/subjects/${id}/${kind}?limit=20&offset=${offset}`;
  // Public reading on the new-site API is separate from the account API.
  // Never send the user's api.bgm.tv token to this host.
  let data;
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.request({
      url: `https://next.bgm.tv/p1${path}`,
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
      },
      connectTimeout: 12000,
      readTimeout: 18000,
    });
    if (response.status < 200 || response.status >= 300)
      throw new CommunityHttpError(response.status);
    data = response.data;
  } else {
    const response = await fetch(`/community-api${path}`, {
      credentials: "omit",
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok) throw new CommunityHttpError(response.status);
    data = await response.json();
  }
  if (
    !data ||
    !Array.isArray(data.data) ||
    !Number.isInteger(data.total) ||
    data.total < 0 ||
    data.data.some(
      (row: CommunityItem) =>
        !row ||
        !Number.isInteger(row.id) ||
        !row.user ||
        (kind === "comments"
          ? typeof (row as SubjectComment).comment !== "string"
          : !Number.isInteger((row as SubjectReview).entry?.id)),
    )
  )
    throw new Error("评论资料格式发生变化，请前往 Bangumi 原站阅读。");
  if (!data.data.length && offset < data.total)
    throw new Error("评论列表未完整返回，请重试或前往原站。");
  const next = offset + data.data.length;
  return {
    data: data.data,
    total: data.total,
    source: "api",
    next: next < data.total ? { offset: next } : undefined,
  };
}
