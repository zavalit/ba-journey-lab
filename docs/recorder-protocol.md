# Recorder protocol, version 1

How the Journey Recorder extension hands a recording to this lab. The extension is a separate program in another repository (AGPL-3.0-only). The two share this description and no code.

They speak over Chrome's [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging): each message is JSON in UTF-8, preceded by its length in four bytes. Chrome starts the receiving program as `org.openuji.journey_recorder`, once per recording, and only for the extension `lfmecjbagchoambkikkcekijlmcambgg`.

A recording is one tab and every tab that is opened from there, by links or by scripts. Their resources and steps arrive together.

## Order

| From the extension | Answer |
| --- | --- |
| `hello` | `ready` |
| `begin` | none |
| `resource`, followed by its `chunk`s if it has content | `ack` for every `chunk` |
| `step`, at any time after `begin`, also between two chunks | none |
| `finish` | any number of `progress`, then `review` |
| `save` | `saved`, or another `review` if the decision is not possible |

- At most four chunks are under way without an `ack`.
- Chunks of two resources never mix.
- **Nothing is written before `save`.** If the connection ends before, the program drops everything.
- Anything that is not described here ends the recording with `failed`. The reason names the place of the fault and never the value found there.
- A recording of somebody who is signed in ends with `failed` and the reason `signed-in`. The program checks that on its own: the page has to be the first request, with its raw headers and without a cookie, and no document may come back from a sign-in.

## Messages from the extension

| Type | Fields |
| --- | --- |
| `hello` | `protocol`: 1 |
| `begin` | `page`: address. `environment`: `userAgent`, `language`, `timezone`, `viewport` (`width`, `height`), `scaleFactor` |
| `resource` | `id`, `startedAtMs`, `kind`, `request`, `response`, `size`, `encoding`, `rawHeaders`, `missing` |
| `chunk` | `id` of the resource, `seq` from 0, `data`, `last` |
| `step` | `step`, see below |
| `finish` | `storage`: the values that the page keeps in the browser. The program looks for them in the contents and never writes them |
| `save` | `name`: small letters, digits and hyphens. `answers`: a choice for each kind of question. `without`: hosts to leave out |

Fields of `resource`:

| Field | Meaning |
| --- | --- |
| `kind` | Chrome's word for it, such as `Document`, `Script` or `Fetch` |
| `request` | `method`, `url`, `headers`, `body` or `null` |
| `response` | `status`, `mimeType`, `headers`, or `null` if none came. A redirect is a resource of its own |
| `size` | length of the unpacked content in bytes |
| `encoding` | `utf8` or `base64`: how the chunks are written. `null`: no chunks follow |
| `rawHeaders` | `false` if the headers are only those a page may see, so without cookies |
| `missing` | why there is no content: `too-large`, `unfinished`, `failed` or `unavailable`. Absent if nothing is missing |

Header names are in lower case. Several `set-cookie` headers are separated by line breaks.

A `step` is one key or click:

| Field | Meaning |
| --- | --- |
| `atMs`, `url` | when, and in which document |
| `action` | `{ kind: "key", key, modifiers }` or `{ kind: "click", target }` |
| `before` | the focused element before it |
| `after` | `{ kind: "focus", element, sameElement, url, dialogs }`, or `{ kind: "document-left" }`. `url` and the open `dialogs` are those after the step |

An element is what Chrome computes for assistive technology. It is `null` if there was none or it could not be read.

| Field | Meaning |
| --- | --- |
| `role`, `name` | as computed |
| `states` | those of `expanded`, `pressed`, `checked`, `selected`, `disabled`, `modal`, `hasPopup`, `invalid`, `required` that Chrome reports |
| `within` | the dialogs, landmarks, groups, lists of choices and tables around it, with `role` and `name`, from the inside out |
| `position` | `index` from 0 and `of`: which one it is among those of the same role and name in its document, or `null` |

Steps can arrive in another order than they happened, because each frame and each tab reports its own. `atMs` orders them, and `url` tells the document.

A click is the press of the main button. Some pages act on the press itself, and then no click follows, because the element or the whole document is gone. It is a step all the same.

A step says nothing that is not in this list, and the program refuses one that does. Typing is one step with the key `Text`, and so is text that comes without a key, such as from a menu, dictation or the browser's own filling in. What was typed, and how much, is not recorded.

## Answers

| Type | Fields |
| --- | --- |
| `ready` | `protocol` |
| `ack` | `id`, `seq`: this chunk is stored |
| `progress` | `stage`, `done`, `of`: how far the program is with the examination. For the person only, and nothing depends on it |
| `review` | `review`: what a person has to decide, see below |
| `saved` | `saved`: `name`, `files`, `bytes`, `leftOut`, `steps`, and the `commands` to run next |
| `failed` | `reason` |

The stages of `progress`, in this order:

| Stage | What the program does | `done` and `of` count |
| --- | --- | --- |
| `contents` | looks for private values in the files | files |
| `addresses` | compares addresses and requests with what the site offered | files |
| `questions` | puts together what a person has to decide | one step |

A `review`:

| Field | Meaning |
| --- | --- |
| `name` | a suggestion, or the refused name |
| `hosts` | every `host` with its `files` and `bytes` |
| `questions` | see below |
| `replaced` | how many values of the browser session are replaced without a question |
| `problem` | why the last `save` was not possible: `name-invalid`, `name-taken` or `page-left-out` |

A question has a `kind`, some `examples`, their `count`, some of the `files` they are in, whether they are `onPage` itself, and the possible `choices`.

| Kind | What it is about | Choices |
| --- | --- | --- |
| `email`, `phone`, `bank`, `ip` | such values in files that the site does not declare the same for everybody | all |
| `entered` | values from the address of the page, and what may have been typed and came back | all |
| `media` | pictures and other files that the site does not declare the same for everybody | `keep`, `leave-out` |
| `name` | names of elements with a word that is in no content | `keep`, `leave-out` |
| `consent` | what was allowed in a cookie dialog, if it is written as the Transparency and Consent Framework 2 prescribes. The examples are the names of the cookies | `keep`, `replace` |

- `keep`: as it is. `replace`: letters become x and digits 0. `leave-out`: files with it are left out, and names with it stay open.
- **No answer counts as `leave-out`**, and for `consent` as `replace`.
- A consent that is kept loses the time of the day. The cookies that an answer set for it are kept with it, without their end and only if they hold nothing else and a script can read them. Pages often wait for a consent, so without it a chat or a video may load forever in the replica.
- Texts of one or two letters and numbers of up to four digits say too little about a person to be asked about.

## Limits

| | Bytes |
| --- | --- |
| One chunk | 1,048,576 characters |
| One file | 64 MiB. A larger one is listed as `too-large` |
| One recording | 512 MiB. Beyond that the program ends it |
| One answer to the extension | Chrome allows 1 MB, so a `review` holds examples only |

## What the messages contain

Real content: cookies, answers of servers, names of elements. The program keeps all of it in memory, and writes only what the decision allows. Values of the browser session and bodies of requests are never written. The only cookies that can be are those of a `consent`. A typed text is written only if it came back in an answer and the person chose to keep it.
