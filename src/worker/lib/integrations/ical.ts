export interface ParsedIcalEvent {
  uid: string;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
}

function unescapeIcalText(str: string): string {
  return str
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function parseIcalDate(raw: string): { iso: string; allDay: boolean } | null {
  const v = raw.trim();
  // YYYYMMDD (終日)
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (dateOnly) {
    return {
      iso: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T00:00:00+09:00`,
      allDay: true,
    };
  }
  // YYYYMMDDTHHMMSSZ (UTC) またはローカル時刻
  const dateTime = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(v);
  if (dateTime) {
    const [, y, m, d, hh, mm, ss, z] = dateTime;
    if (z === "Z") {
      return { iso: `${y}-${m}-${d}T${hh}:${mm}:${ss}Z`, allDay: false };
    }
    return { iso: `${y}-${m}-${d}T${hh}:${mm}:${ss}+09:00`, allDay: false };
  }
  return null;
}

/**
 * RFC 5545 準拠の iCalendar (.ics) テキストから VEVENT 一覧を抽出する。
 */
export function parseIcal(icsText: string): ParsedIcalEvent[] {
  // 折り返し行（CRLF + スペース/タブ）を結合
  const unfolded = icsText.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);

  const events: ParsedIcalEvent[] = [];
  let inEvent = false;
  let current: Partial<ParsedIcalEvent> = {};

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      inEvent = true;
      current = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (inEvent && current.title && current.startAt) {
        events.push({
          uid: current.uid || `${current.startAt}_${current.title}`,
          title: current.title,
          description: current.description ?? null,
          startAt: current.startAt,
          endAt: current.endAt ?? null,
          allDay: Boolean(current.allDay),
        });
      }
      inEvent = false;
      current = {};
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const keyPart = line.slice(0, colonIdx).toUpperCase();
    const valuePart = line.slice(colonIdx + 1);
    const propName = keyPart.split(";")[0];

    if (propName === "UID") {
      current.uid = valuePart.trim();
    } else if (propName === "SUMMARY") {
      current.title = unescapeIcalText(valuePart.trim());
    } else if (propName === "DESCRIPTION") {
      current.description = unescapeIcalText(valuePart.trim()) || null;
    } else if (propName === "DTSTART") {
      const parsed = parseIcalDate(valuePart);
      if (parsed) {
        current.startAt = parsed.iso;
        current.allDay = parsed.allDay || keyPart.includes("VALUE=DATE");
      }
    } else if (propName === "DTEND") {
      const parsed = parseIcalDate(valuePart);
      if (parsed) {
        current.endAt = parsed.iso;
      }
    }
  }

  return events;
}
