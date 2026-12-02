# Project work in Branchline 1.2.1

Open a conversation and choose **Desk options (…) → Open project**. You can also find **Open project** in Branch details. Choose the folder, select which model connections may read or edit, and press **Use project**. Chairs sharing a connection share its folder grant. Their Coat pockets decide which file tools they can use. The desk remembers the project when you return.

## Work on a file

- In **Files**, open a folder, choose **#file**, then **Use passage in message**. The composer keeps your draft and inserts the relative path, selected passage and saved source revision. Typing `#file` followed by Tab opens the picker.
- In a source preview, **Assign to a chair** puts a named task in the composer. Write the assignment and expected deliverable. The source is marked as background. Review and send. Chairs can also supply references and a deliverable when they request peer work.
- Use **Open game** beside a saved HTML file to play it in your regular browser. Open files you trust.
- **Changes → Review edit** shows the author and before/after text for file changes made through Branchline’s file tools. **Undo this edit** restores a matching revision. Undoing a creation removes the matching created file. If someone has since changed the file, review the conflict.

## Read larger originals

Attach UTF-8 text, PDF, DOCX or ZIP using the composer, or choose **Project → Sources → Add original**. Large originals are stored once by content hash. The streaming source limit is 512 MiB. A directly selected still PNG, JPEG or WebP can be up to 64 MiB and 20 megapixels. Models receive a sized view.

Use **Sources** to find a ZIP member or open the next passage. The reader marks PDF pages and DOCX paragraphs. Image-only PDF pages may have no extractable text. A selected passage works with Tools off. A tool-capable chair can follow its project source ID and revision using **read_desk_record**. Paged text offsets are UTF-8 byte positions. Sources from granted folders keep their connection restrictions.

An accepted send clears the submitted file and unpinned pictures from the composer. Queued recipients retain their own snapshots. **Look again** can bring a sent picture back.

## Run and review a check

In **Checks → Save a named check**, give an executable its exact arguments, one per line. Review the project's working folder. An approved program runs with your Windows account. **Run check** records its command, output, exit status and source revisions, including uncommitted files. Project snapshots skip Git internals, dependency caches and common compiled-output folders. **Open result** shows tested revisions. A recognized diagnostic opens its source line and identifies a changed file. **Run again** links a new result to the earlier run. A chair with the approved-program pocket can run the same saved action.

## See what a chair received

Open the context cloud and select **Recorded input by chair**. The most recent saved input for each chair is counted in UTF-16 content characters, grouped by conversation, sources, guidance and tool output. Earlier bulky tool results use short source references. The full evidence remains in its recorded conversation source. Tools-off turns can carry an excerpt. The explicit full-history choice after a handoff remains available.

In **Project → Sources → Public reads**, **Approve retry** reads only the recorded failed URL and keeps both attempts. You can insert a successful retry into your draft.

## Work with GitHub

Use Git for Windows. A signed-in GitHub CLI (`gh`) supports posting issue claims and opening pull requests from the desk. **GitHub** can clone an owner/repository into an empty selected folder, switch or create a branch, and show the working and staged changes. Stage the specific files, review the staged diff and then commit. Commits use the identity configured in Git.

**Publish to GitHub** displays the repository, branch and commit. **Push this commit**, **Post claim**, and **Submit pull request** are separate human actions. For a fork, choose the upstream repository and base branch when submitting. Follow the contributing instructions of the actual project. The desk records the result of the chosen action.
