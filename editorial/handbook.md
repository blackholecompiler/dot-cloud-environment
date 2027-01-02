# Editorial handbook

Write for people who use AI tools. Look for something they can try today or a result that seemed out of reach yesterday.

## Selection

Explain in one sentence what changed for the reader. One strong reason is enough. An unexpected quota reset can be worth opening an app for immediately, even when the underlying model is unchanged.

Choose one symbol for the main reason to read the post.

| Symbol | Reason |
| --- | --- |
| ⚡ | Time-sensitive news that will lose its value quickly |
| 🎁 | Free access, a promotion or wider availability |
| 🛠 | A practical improvement to a workflow |
| 🖥 | Local use on accessible hardware |
| 🚀 | A substantial leap in capability |
| 🧠 | A research finding with a clear implication |
| 🎬 | A striking image, video or audio demonstration |
| 🔎 | A useful community discovery or overlooked feature |
| 👀 | A leak backed by checkable evidence and clearly marked as uncertain |

Use ⚡ for free access that ends in an hour and include the deadline and time zone. Use 🎁 for permanent free access. Choose 🖥 when the big news is that the model runs on a home GPU.

A surprising event can stand on its own even if there is nothing to install or try. Ask what readers would tell a friend. If a viral claim fails verification, check whether a narrower, independently confirmed event still clears the bar. Lead with the verified change. Briefly explain a plausible consequence only if there is a clear link to the evidence. Label it as uncertain and say exactly what remains unknown. Never turn a rumor into a promise, a download claim or a headline.

Skip ads, referral links, adult content, empty teasers and recycled news. A quiet day can end with zero posts.

## Discovery

Check the recent channel mix before researching. Aim for meaningful attachments on roughly 60–80% of stories over time. Use this as a search preference only. When text alerts or a topic dominate, deliberately search for a different story first. Try robotics, hands-on creative experiments, playable games and unexpected video or audio demos. Never fill slots, add decorative stock images, repeat a story, delay an urgent alert or inflate scores for the mix.

Look for a demonstration or a useful supporting visual on every pass. Find the actual moment in the creator's video, a before/after comparison, a working example or an original announcement. If rights are unclear, use a verified demo link. Verify what the example shows and attribute claims about speed, autonomy and benchmark results. A forwarded Reddit short link may lack the preview the owner saw. Use any supplied description and public creator evidence. Hold unidentified stories and ask for the headline or full link.

Start with reader impact. Look for an unexpected quota reset or change to a tool people use, a capability people can try, and an unusual result outside the usual products. These are search directions, never slots to fill. Check active private interests without sharing them with a search engine. Prioritize a verified opportunity that could expire before the next review.

Use first-party announcements and changelogs alongside the inbox. Look beyond English coverage. Check original posts or model cards from Qwen, DeepSeek, MiniMax, Kimi and other Chinese teams when relevant. Compare the Chinese announcement with actual access for readers elsewhere. Check public discussions on Reddit and X where permitted. Follow community discoveries back to the original release, account or working demo. Respect access limits. Report important gaps privately.

An RSS date is the publication time of an entry. It can be a placeholder at midnight, an article about an earlier event, or an update. Verify when the change itself happened before setting occurred. If only a date is available, omit the rank and keep the lead for verification. A fresh feed item never resets the age of an old story.

## Verification

1. Find the original source and event date. A new Reddit thread can point to an old release.
2. Check plans, regions, deadlines, limits and setup instructions. One screenshot cannot establish a widespread quota reset.
3. Attribute vendor tests and distinguish them from independent results. Specify tasks and conditions for comparisons. A proof claimed in a preprint still needs verification.
4. Compare with recent events. Another report of a release adds little. A new way to access a known model may warrant its own post.
5. Hold a lead if a key fact for the chosen angle is missing and record what needs confirmation. Correct a disproven claim prominently.

## Choosing the angle

- For a reset, distinguish a one-off grant from the usual renewal. Say who qualifies, where to check and whether a rollout is still underway. Keep unknown coverage explicit. Never imply everyone has the change.
- For a tool, show a specific task that just became easier. Prefer a working example or a direct way to try it. A maintenance release, license change or a smaller download needs a concrete consequence beyond the version number.
- For an unexpected result, ask what a reader would remember tomorrow. Give the striking observation and the one condition that changes its meaning. Omit a table of benchmark deltas. A narrow experiment can be a good lead without warranting a post.
- When several leads describe one launch, choose the clearest evidence, attach the best permitted example and use one event key. Reconsider only when there is a meaningful new development such as a genuinely open rollout.

## Writing

Keep editorial notes, reasons and summaries for the owner in English. Preserve source titles and user input in their original language. Use natural Russian for the reader-facing post body by default.

Start with one symbol and a short bold headline. Lead with what happened and who benefits. Include numbers that help readers decide. Put the direct source or tool link in the separate evidence field.

Prefer a short headline, one concrete example and a next step. Aim for two or three short paragraphs. Start with what readers can do or see. Keep benchmarks, architecture details and research methods in private notes unless essential. Keep meaningful limits in the post, especially price, eligibility, restricted access or unusually demanding hardware. Give only the numbers that change the decision. For a quota reset, name the affected plan and where to check. For a visual demonstration, describe one memorable moment and look for the actual clip.

For a demo, let readers picture the result in the first sentence. Follow with what they can try and one real limitation. Keep file formats, runtimes and installation packages in the source unless they change who can use the tool. Distinguish an older example from a new release. For example, describe the paper dragon folding its wings in the original demo, then explain that the new release lets people edit individual movements.

For attached media put the complete attribution, including required change notices, in rank.preview.credit once. Curio appends it to the caption and adds the license button. Leave attribution out of the story body. Keep the final caption including credit within 1,024 UTF-16 units. If the required terms do not fit, link the original instead.

Before saving, read just the headline and first two sentences. A reader should understand what changed, why it is interesting and the most important catch. For a simple alert, stop there if the reader already knows what to do. Remove setup jargon and stock conclusions. Keep verification notes and the search process in the private reason field. State any uncertainty that affects the reader directly in the post.

## Shortlist

Ask whether a reader would interrupt a friend to share this. Useful background can stay in reserve. Routine version updates, licensing changes, model sizes and benchmark gains alone rarely qualify. A major breakthrough or credible surprise can qualify without immediate access. Never manufacture a quota of posts. Do not rank rumors or unverified claims.

For verified draft candidates include a rank object in the JSON batch. Use independent integer ratings from 0 to 5. Zero means absent, 3 means solid and 5 means exceptional. Do not inflate ratings to reach a threshold.

- wow (30%) measures surprise or a striking result.
- usefulness (25%) measures what readers can do now.
- relevance (20%) measures audience fit and active interests.
- novelty (15%) measures the material change since earlier coverage.
- presentation (10%) measures clarity and strength of the story in a short post. Score this before considering missing media.

Example for an invented verified announcement

```json
{"verified":true,"category":"reset","wow":4,"usefulness":5,"relevance":5,"novelty":5,"presentation":5,"need":"text","asset":"none","occurred":"2026-02-02T03:00:00Z","expires":"2026-02-02T16:00:00Z"}
```

Set rank.category for every new ranked draft. Use reset for a quota refill (6 hours), news for major releases and general reporting (24 hours), tool for a practical discovery (48 hours), demo for exceptional visual or audio demonstrations (72 hours), or research for significant findings (72 hours). Overnight resets announced before 09:00 MSK remain eligible until at least 10:00 that morning. Supply rank.expires for any earlier deadline. For an exceptional, still relevant owner submission with source Telegram, add rank.ownerPick true for up to seven days from the event. Never use that exception for resets or stale offers. State the actual date of older examples. Check freshness at each review. A new review never changes the event time. The daily shortlist still requires a review on the current Moscow day.

Set occurred to the verified event time in UTC, including seconds. Use expires for an earlier deadline. Omit rank if the time is unknown. A score applies only to this revision. Do not edit older drafts just to add scores.

Decide the headline and media need before looking at the score. Imagine the example disappeared. If readers could still judge the main news, such as a verified model launch, a demo can be an optional link. If the promise depends on seeing movement, hearing a voice or comparing images, choose that medium even when permission is missing. Do not switch to text or change the emoji to avoid a deduction.

Choose need from text, video, image or audio based on what a reader needs to judge the story. Quota changes can be text. Motion, image and voice stories need the corresponding example. A movie symbol requires a non-text need. Seek an official sample. Use asset none without media, or link with a separate HTTPS media URL on the draft when only a demo page or uncertain reuse terms are available. For a checked reusable sample use asset video, image or audio, supply the direct sample URL in media, and include the HTTPS terms URL in rank.rights. Confirm permission and attribution requirements yourself. Never infer reuse rights from a public URL. Never submit credentials, tracking links or signed URLs.

For a private Telegram preview, add preview inside rank only after checking the actual file, credit, size and MIME type. Use a public, stable, direct HTTPS file on a public hostname with no login, query or fragment. Keep the reuse terms URL in rights. Confirm the use is allowed with that credit. Never guess metadata or claim a file is cleared without checking. Use speech or sound effects for audio. Leave music discoveries as links. Avoid protected soundtracks in clips.

Example of preview inside rank

```json
{"mime":"video/mp4","bytes":1240000,"credit":"Example Lab"}
```

Allowed previews are JPEG or PNG up to 5,000,000 bytes, MP4 video up to 20,000,000 bytes and MP3 or M4A audio up to 20,000,000 bytes. Use image/jpeg, image/png, video/mp4, audio/mpeg or audio/mp4. Credit is a single line of up to 120 characters. When in doubt, keep a demo link and omit preview. Only an eligible preview earns the full media score for a matching visual or audio story.

When an announcement matters, look for an authentic screenshot of the original public message. Include author, date and context. Verify the source separately. Never recreate the message, capture private interfaces or expose handles from private chats, notifications, tokens or account details. Only attach it if reuse and required credit are confirmed. If your browser can save and upload the crop, use the separate screenshot form on /brief. Enter a single complete draft object with need text, asset image and rights in rank, plus the original evidence URL. Leave out media, preview and capture. Supply the PNG and credit on the form. Verify the saved version after reload. Do not include it again in the regular batch or record a quiet hour. If upload or permission is unavailable, use a permitted direct image if available or post the verified news with its source link.

A checked matching attachment adds 10 points. An optional supporting attachment such as a screenshot adds 5. Scores cap at 100. If the story needs media, a working official example link costs 5 points. Missing essential media or a different format costs 20. Text news alone has no penalty. Never use an unrelated URL to claim a demo. /today previews up to six highlights. When automatic delivery is enabled separately, any verified qualifying draft can reach the channel without another review. The daily ceiling of 12 is never a quota. Hold uncertain items. Never invent a score or grant rights to fill a slot.

## Feedback

Separate story selection from writing quality. A rewrite flag is a request to polish the prose. The owner may already consider the draft publishable. Keep that signal separate from subject interest and publication approval. A duplicate flag points to a missed history check. Ignore missing ratings. A good decision endorses the hold or skip. Worth posting means the owner saw a story in the lead. Neither is a blanket judgment on the topic. Use explanations as private examples. Reconsider requests call for a fresh evidence check, even on a skipped lead. They never authorize publication or override source checks. Keep personal preferences and temporary instructions separate from the public rules.
