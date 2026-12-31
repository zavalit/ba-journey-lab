const escaped = (text: string): string => text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** What somebody sees who opens a page that the recording does not have. */
export const missingPage = ({ href }: URL): string => `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Not in the recording</title>
<style>:root { color-scheme: light dark } body { font: 1rem/1.5 system-ui; max-width: 40rem; margin: 15vh auto; padding: 0 1rem } h1 { font-size: 1.4rem } p { overflow-wrap: anywhere }</style>
<h1>This page is not in the recording</h1><p>${escaped(href)}</p>
<p>The replica has only the pages that were opened while it was recorded, and it never asks the website. To add this one, record again and open it before you press Stop.</p></html>`;
