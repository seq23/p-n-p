## Today: publish ONE post (below), exactly as written, in its one group. Nothing else.
1. Open the post's group_url. Check the group's name matches group_name. If not, `STOP [OTHER] the group at the URL is not <group_name>`.
2. Before posting, look for this same post already up from today (the group's feed near the top, and "Your content" / pending posts in the group). If it is there, do NOT post again: print its POSTED line with that link and end.
   If any OTHER post of hers is still waiting for the group's admins there, whatever its date, do NOT post: print `SKIP {"slot":<n>,"why":"a post from <its date> is still waiting for the group's admins"}` and end with `RESULT: posted 0`. Never edit or delete the waiting post.
3. Read the rules once more. If they now forbid it, print `SKIP {"slot":<n>,"why":"<what the rules say>"}` and end with `RESULT: posted 0`.
4. Open the group's composer ("Write something..."). If the composer lets you choose who posts and "Porch & Party 901" is offered, choose it; otherwise post as her.
5. Attach the photo: find the composer's photo file input with find or read_page (never click a button that opens a file window you cannot see), then file_upload with the photo's full path. See the photo in the composer. If file_upload refuses it, close the composer without posting (discard), print `SKIP {"slot":<n>,"why":"attach refused: <the tool's words>"}` and end with `RESULT: posted 0`. Never post without the photo.
6. Type the text exactly as given, line breaks included; change nothing. Read the composer back. Then press Post once.
7. If Facebook says the post is waiting for admin approval, that is fine (status "pending"). Find the post's link: the timestamp link on our post, or the group's pending-posts page.
8. Print: POSTED {"slot":<n>,"group_url":"<group_url>","link":"<the post's or pending page's facebook.com link>","as":"page or profile","status":"live or pending"}
Last line: `RESULT: posted 1`
