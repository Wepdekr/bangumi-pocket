import type { CommunityItem, CommunityKind } from "./community-api";
import { imageUrl } from "./images";

const ORIGIN = "https://bgm.tv";
const text = (element: Element | null) => element?.textContent?.trim() ?? "";

function publicDate(value: string) {
  const stamp = /(\d{4})-(\d{1,2})-(\d{1,2}) (\d{1,2}):(\d{2})/.exec(value);
  if (!stamp) return 0;
  const [, year, month, day, hour, minute] = stamp;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute}:00+08:00`;
  return Date.parse(iso) / 1000 || 0;
}

function publicAuthor(row: Element, selector: string, image?: string) {
  const link = row.querySelector(selector);
  const username = /^\/user\/([^/?#]+)$/.exec(
    link?.getAttribute("href") ?? "",
  )?.[1];
  if (!username || row.getAttribute("data-item-user") !== username) return;
  const avatar = imageUrl(image);
  return {
    username,
    nickname: text(link),
    avatar:
      avatar && new URL(avatar).hostname === "lain.bgm.tv"
        ? { medium: avatar, small: avatar }
        : undefined,
  };
}

export function parsePublicComments(
  html: string,
  id: number,
  kind: CommunityKind,
  page: number,
) {
  // Parse in an inert template, and pass only plain text and known IDs to React.
  const template = document.createElement("template");
  template.innerHTML = html;
  const doc = template.content;
  const subjectPath = `/subject/${id}`;
  const path = `${subjectPath}/${kind}`;
  const list = doc.querySelector(
    kind === "comments" ? "#comment_box" : "#entry_list",
  );
  const column = list?.closest("#columnInSubjectA");
  const pagination = column?.querySelector(".page_inner");
  const current = pagination
    ? Number(text(pagination.querySelector(".p_cur")))
    : 1;
  if (
    !list ||
    !column ||
    current !== page ||
    doc.querySelector("#headerSubject h1 a")?.getAttribute("href") !==
      subjectPath ||
    doc
      .querySelector("#headerSubject .subjectNav a.focus")
      ?.getAttribute("href") !== path
  )
    throw new Error("原站评论页面格式发生变化，请稍后重试。");

  const data: CommunityItem[] = [];
  const rows = list.querySelectorAll(":scope > .item");
  for (const row of rows) {
    if (kind === "comments") {
      const image = row.querySelector(".avatarNeue")?.getAttribute("style");
      const avatar =
        /background-image\s*:\s*url\(['"]?([^'"\s)]+)['"]?\)/i.exec(
          image ?? "",
        )?.[1];
      const user = publicAuthor(row, ".text a.l[href^='/user/']", avatar);
      const comment = row.querySelector(".text .comment");
      const commentId = Number(
        /^likes_grid_(\d+)$/.exec(
          row.querySelector(".likes_grid")?.id ?? "",
        )?.[1],
      );
      if (
        !user ||
        !comment ||
        !Number.isSafeInteger(commentId) ||
        commentId <= 0
      )
        continue;
      const rate =
        Number(
          /\bstars(10|[1-9])\b/.exec(
            row.querySelector(".starlight")?.className ?? "",
          )?.[1],
        ) || 0;
      const content = comment.cloneNode(true) as Element;
      for (const br of content.querySelectorAll("br")) br.replaceWith("\n");
      const date = row.querySelector(".text > small.grey:last-of-type");
      data.push({
        id: commentId,
        user,
        rate,
        comment: text(content),
        type: 0,
        updatedAt: publicDate(text(date)),
      });
    } else {
      const user = publicAuthor(
        row,
        ".time a[href^='/user/']",
        row.querySelector(".cover img")?.getAttribute("src") ?? undefined,
      );
      const title = row.querySelector(".title a");
      const blogId = Number(
        /^\/blog\/(\d+)$/.exec(title?.getAttribute("href") ?? "")?.[1],
      );
      if (!user || !text(title) || !Number.isSafeInteger(blogId) || blogId <= 0)
        continue;
      const time = text(row.querySelector(".time"));
      const replies =
        Number(
          /^(\d+)\s*回复$/.exec(
            text(row.querySelector(`.time a[href='/blog/${blogId}']`)),
          )?.[1],
        ) || 0;
      data.push({
        id: blogId,
        user,
        entry: {
          id: blogId,
          title: text(title),
          summary: text(row.querySelector(".entry .content")),
          replies,
          createdAt: publicDate(time),
        },
      });
    }
  }
  if (rows.length && !data.length)
    throw new Error("原站评论内容暂时无法读取。");

  const hasNext = [...(pagination?.querySelectorAll("a.p[href]") ?? [])].some(
    (link) => {
      try {
        const url = new URL(link.getAttribute("href") ?? "", ORIGIN + path);
        if (url.origin !== ORIGIN) return false;
        return kind === "comments"
          ? url.pathname === path &&
              url.searchParams.get("page") === String(page + 1)
          : url.pathname === `${path}/${page + 1}.html`;
      } catch {
        return false;
      }
    },
  );
  return { data, hasNext };
}
