import { Capacitor, CapacitorHttp } from "@capacitor/core";
import type { Subject, User } from "./types";
import {
  readPublicTimeline,
  mergePublicTimeline,
  localizePublicTimeline,
} from "./public-timeline";
export type TimelineSubject = Pick<
  Subject,
  "id" | "name" | "type" | "images"
> & { nameCN?: string };
export type FriendEvent = {
  id: number;
  uid: number;
  cat: number;
  type: number;
  createdAt: number;
  replies: number;
  batch?: boolean;
  // Already-decoded text from the original public timeline; render as plain text.
  webSummary?: string;
  // The original site's historical count can include non-main or obsolete IDs.
  invalidProgress?: boolean;
  reactions?: TimelineReaction[];
  user?: User;
  memo: {
    subject?: {
      subject: TimelineSubject;
      collectID?: number;
      rate?: number;
      comment?: string;
    }[];
    progress?: {
      single?: {
        subject: TimelineSubject;
        episode: { id?: number; sort: number; name?: string; nameCN?: string };
      };
      batch?: {
        subject: TimelineSubject;
        epsUpdate?: number;
        epsTotal?: string;
        volsUpdate?: number;
        volsTotal?: string;
      };
    };
    status?: {
      tsukkomi?: string;
      sign?: string;
      nickname?: { before: string; after: string };
    };
    blog?: { id: number; title: string; summary?: string };
    index?: { title?: string };
  };
};
export type TimelineReaction = {
  value: number;
  users: Pick<User, "id" | "username" | "nickname">[];
};
// Official frontend packages/utils/reactions.ts (legacy LikeCore mapping).
export const reactionImages: Record<number, string> = {
  0: "44",
  79: "40",
  54: "15",
  140: "101",
  62: "23",
  122: "83",
  104: "65",
  80: "41",
  141: "102",
  88: "49",
  85: "46",
  90: "51",
};
export function reactionTarget(event: FriendEvent) {
  if (event.cat === 5)
    return {
      path: `/timeline/${event.id}/like`,
      values: Object.keys(reactionImages).map(Number),
    };
  const item = event.memo.subject?.[0];
  if (
    event.cat === 3 &&
    !event.batch &&
    event.memo.subject?.length === 1 &&
    item?.comment &&
    item.collectID
  )
    return {
      path: `/subjects/-/collects/${item.collectID}/like`,
      values: [0, 104, 54, 140, 122, 90, 88, 80],
    };
  return undefined;
}
export async function setTimelineReaction(
  token: string,
  event: FriendEvent,
  value: number | null,
) {
  const target = reactionTarget(event);
  if (!target || (value !== null && !target.values.includes(value)))
    throw new Error("这条动态暂不支持该表情互动。");
  await friendsRequest(
    token,
    target.path,
    value === null ? "DELETE" : "PUT",
    value === null ? undefined : { value },
  );
}
async function friendsRequest<T>(
  token: string,
  path: string,
  method = "GET",
  body?: { value: number },
): Promise<T> {
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(body ? { "Content-Type": "application/json" } : {}),
  };
  let data: unknown;
  let status = 0;
  const stage =
    path === "/friendlist"
      ? "好友列表"
      : path.startsWith("/timeline?")
        ? "动态列表"
        : path.includes("/timeline?")
          ? "个人时间线"
          : "好友资料";
  const signature = (error: unknown) => {
    const detail = error as {
      name?: unknown;
      code?: unknown;
      message?: unknown;
    } | null;
    return [detail?.name, detail?.code, detail?.message]
      .filter((value) => typeof value === "string")
      .join(" ");
  };
  const invalidData = (error: unknown) =>
    error instanceof SyntaxError ||
    /JSONException|JSON parse|Unexpected token/i.test(signature(error));
  const failure = (error: unknown) => {
    if (method !== "GET") return "表情提交未获确认，请刷新动态确认结果后重试。";
    if (invalidData(error))
      return `读取${stage}时返回了无法解析的数据，请稍后重试。`;
    const reason = signature(error);
    if (/UnknownHost|Unable to resolve host|ENOTFOUND|EAI_AGAIN/i.test(reason))
      return `无法解析动态服务地址（${stage}），请检查网络或 DNS 后重试。`;
    if (/SSL|TLS|Certificate|CertPath/i.test(reason))
      return `与动态服务的安全连接失败（${stage}），请检查系统时间或网络后重试。`;
    if (/Timeout|timed?\s*out|AbortError|ETIMEDOUT/i.test(reason))
      return `读取${stage}超时，请稍后重试。`;
    return `无法连接动态服务（${stage}），请检查网络后重试。`;
  };
  const send = async () => {
    if (Capacitor.isNativePlatform()) {
      const response = await CapacitorHttp.request({
        url: `https://next.bgm.tv/p1${path}`,
        method,
        data: body,
        headers: {
          ...headers,
          "User-Agent":
            "BangumiPocket/0.12.6 (Android; personal unofficial client)",
        },
        disableRedirects: true,
        connectTimeout: 12000,
        readTimeout: 18000,
      });
      status = response.status;
      data = response.data;
    } else {
      const response = await fetch(`/friends-api${path}`, {
        method,
        body: body ? JSON.stringify(body) : undefined,
        headers,
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(18000),
      });
      status = response.status;
      if (response.ok) {
        const raw = await response.text();
        data = raw ? JSON.parse(raw) : undefined;
      }
    }
    if (typeof data === "string" && status >= 200 && status < 300)
      data = data.trim() ? JSON.parse(data) : undefined;
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await send();
      break;
    } catch (error) {
      // Read-only transport failures can be retried. Never repeat a reaction
      // write whose result may already have reached the server.
      if (method === "GET" && attempt === 0 && !invalidData(error)) continue;
      throw new Error(failure(error));
    }
  }
  if (status === 401 || status === 403)
    throw new Error("当前授权无法读取动态，请在收藏页更新官方个人令牌后重试。");
  if (status === 429) throw new Error("操作过于频繁，请稍后再试。");
  if (status < 200 || status >= 300)
    throw new Error(
      `动态${method === "GET" ? "读取" : "互动"}失败（${status}），请重试或前往原站。`,
    );
  return data as T;
}

function timelineRows(data: unknown): FriendEvent[] {
  if (
    !Array.isArray(data) ||
    data.some(
      (row) =>
        !row ||
        !Number.isSafeInteger(row.id) ||
        row.id <= 0 ||
        !Number.isSafeInteger(row.uid) ||
        typeof row.createdAt !== "number" ||
        !row.memo ||
        typeof row.memo !== "object",
    )
  )
    throw new Error("动态资料格式发生变化，请前往原站查看。");
  return data as FriendEvent[];
}

async function mapTimelineUsers<T>(
  ids: number[],
  read: (id: number) => Promise<T>,
) {
  const results = new Array<PromiseSettledResult<T>>(ids.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, ids.length) }, async () => {
      while (next < ids.length) {
        const index = next++;
        try {
          results[index] = {
            status: "fulfilled",
            value: await read(ids[index]),
          };
        } catch (reason) {
          results[index] = { status: "rejected", reason };
        }
      }
    }),
  );
  return results;
}

function missingCollection(event: FriendEvent) {
  return event.cat === 3 && !event.memo.subject?.length;
}

// Only request public collections for authors with blank rows on this page.
// Match exact event IDs, without importing other activity or moving the cursor.
async function fillMissingCollections(
  events: FriendEvent[],
  checkedUser?: number,
) {
  const authors = new Map<number, User>();
  for (const event of events) {
    if (
      missingCollection(event) &&
      event.uid !== checkedUser &&
      event.user?.id === event.uid &&
      event.user.username
    )
      authors.set(event.uid, event.user);
  }
  if (!authors.size) return events;
  const replacements = new Map<number, FriendEvent>();
  await mapTimelineUsers([...authors.keys()], async (id) => {
    const original = await readPublicTimeline(authors.get(id)!, true);
    const missing = events.filter(
      (row) => row.uid === id && missingCollection(row),
    );
    for (const row of mergePublicTimeline(missing, original, id, Infinity))
      if (row.memo.subject?.length) replacements.set(row.id, row);
  });
  return events.map((row) => replacements.get(row.id) ?? row);
}

export async function readUserTimeline(
  token: string,
  user: User,
  until?: number,
) {
  const data = timelineRows(
    await friendsRequest<unknown>(
      token,
      `/users/${encodeURIComponent(user.username)}/timeline?limit=20${until ? `&until=${until}` : ""}`,
    ),
  );
  if (data.some((row) => row.uid !== user.id))
    throw new Error("接口返回的时间线与用户不一致，请刷新重试。");
  const rows = until ? data.filter((row) => row.id < until) : data;
  let events: FriendEvent[] = rows.map((row) => ({ ...row, user }));
  let warning = "";
  if (!until) {
    try {
      events = mergePublicTimeline(
        events,
        await readPublicTimeline(user),
        user.id,
        rows.length ? Math.min(...rows.map((row) => row.id)) : 0,
      );
    } catch {
      warning = "部分近期动态暂时无法核对，可稍后刷新或查看原站时间线。";
    }
  } else {
    events = await fillMissingCollections(events);
  }
  return {
    events: await localizePublicTimeline(events),
    warning,
    cursor: rows.length ? Math.min(...rows.map((row) => row.id)) : undefined,
    hasMore: rows.length > 0,
  };
}
export async function readFriendsTimeline(
  token: string,
  user: User,
  until?: number,
) {
  // The anonymous timeline can silently fall back to the global feed.
  // Verify authentication on friendlist and filter by its authoritative IDs.
  const friends = await friendsRequest<{ friendlist: number[] }>(
    token,
    "/friendlist",
  );
  if (
    !Array.isArray(friends?.friendlist) ||
    friends.friendlist.some((id) => !Number.isInteger(id))
  )
    throw new Error("好友列表格式发生变化，请前往 Bangumi 原站查看。");
  const data = timelineRows(
    await friendsRequest<unknown>(
      token,
      // Official inbox falls back to GLOBAL when there are no friends.
      `${friends.friendlist.length ? "/timeline?mode=friends&" : `/users/${encodeURIComponent(user.username)}/timeline?`}limit=20${until ? `&until=${until}` : ""}`,
    ),
  );
  const rows = until ? data.filter((row) => row.id < until) : data;
  const friendIDs = new Set(friends.friendlist);
  friendIDs.add(user.id);
  let events = rows
    .filter((row) => friendIDs.has(row.uid))
    .map((row) => (row.uid === user.id ? { ...row, user } : row));
  if (rows.length && !events.length)
    throw new Error("接口未返回好友范围的动态，请刷新或前往原站查看。");
  let warning = "";
  let sourceHasMore = rows.length > 0;
  if (friends.friendlist.length) {
    // The inbox index can lag behind individual timelines. Reconcile scoped
    // user pages on refresh AND pagination, keeping one shared ID boundary so
    // newly recovered rows cannot make "load more" skip an unseen interval.
    const authors = new Map<number, User>([[user.id, user]]);
    for (const event of events)
      if (event.user?.id === event.uid) authors.set(event.uid, event.user);
    // The endpoint accepts a username, not a numeric user ID. Resolve every
    // friend before reading their timeline, including friends absent from inbox.
    const missing = new Set([...friendIDs].filter((id) => !authors.has(id)));
    if (missing.size) {
      try {
        let offset = 0;
        while (missing.size) {
          const page = await friendsRequest<{ data: User[]; total: number }>(
            token,
            `/users/${encodeURIComponent(user.username)}/friends?limit=100&offset=${offset}`,
          );
          if (
            !Array.isArray(page.data) ||
            !Number.isSafeInteger(page.total) ||
            page.total < 0 ||
            page.data.some(
              (author) =>
                !Number.isSafeInteger(author.id) ||
                typeof author.username !== "string" ||
                !author.username,
            )
          )
            throw new Error("好友资料格式发生变化");
          for (const author of page.data)
            if (friendIDs.has(author.id)) {
              authors.set(author.id, author);
              missing.delete(author.id);
            }
          offset += page.data.length;
          if (!page.data.length || offset >= page.total) break;
        }
      } catch {
        warning = "部分好友动态暂时无法核对，请稍后刷新重试。";
      }
      if (missing.size) warning = "部分好友动态暂时无法核对，请稍后刷新重试。";
    }
    const pages = await mapTimelineUsers([...friendIDs], async (id) => {
      const author = authors.get(id);
      if (!author?.username) throw new Error("缺少好友用户名");
      const data = timelineRows(
        await friendsRequest<unknown>(
          token,
          `/users/${encodeURIComponent(author.username)}/timeline?limit=20${until ? `&until=${until}` : ""}`,
        ),
      );
      if (data.some((row) => row.uid !== id))
        throw new Error("时间线用户不一致");
      return until ? data.filter((row) => row.id < until) : data;
    });
    const merged = new Map(events.map((event) => [event.id, event]));
    for (const page of pages) {
      if (page.status === "rejected") {
        warning = "部分好友动态暂时无法核对，请稍后刷新重试。";
        continue;
      }
      sourceHasMore ||= page.value.length > 0;
      for (const event of page.value) {
        const inbox = merged.get(event.id);
        if (
          missingCollection(event) &&
          inbox?.uid === event.uid &&
          inbox.cat === 3 &&
          inbox.memo.subject?.length
        )
          continue;
        merged.set(event.id, {
          ...inbox,
          ...event,
          user: authors.get(event.uid),
        });
      }
    }
    events = [...merged.values()];
    events = events
      .filter((event) => authors.has(event.uid))
      .map((event) => ({ ...event, user: authors.get(event.uid) }));
  }
  if (!until) {
    try {
      const original = await readPublicTimeline(user);
      const boundary = rows.length
        ? Math.min(...rows.map((event) => event.id))
        : 0;
      events = mergePublicTimeline(events, original, user.id, boundary);
    } catch {
      warning = [
        warning,
        "部分个人动态暂时无法核对，可稍后刷新或查看原站时间线。",
      ]
        .filter(Boolean)
        .join(" ");
    }
  }
  const page = events.sort((a, b) => b.id - a.id).slice(0, 20);
  return {
    events: await localizePublicTimeline(
      await fillMissingCollections(page, until ? undefined : user.id),
    ),
    warning,
    cursor: page.length ? page[page.length - 1].id : undefined,
    hasMore: sourceHasMore || events.length > page.length,
  };
}
