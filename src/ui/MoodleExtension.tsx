/** The extension is not in the Chrome store, so it is loaded by hand. The zip is made by scripts/pack-extension.mjs. */
export function MoodleExtension() {
  return <div className="stack">
    <p>Open a course in Moodle, click the extension and choose the files. They go straight into your course, without a zip. For Chrome on a computer.</p>
    <div className="row"><a className="button" href="/akademiq-moodle-extension.zip" download="akademiq-moodle-extension.zip">Chrome Extension (Moodle)</a></div>
    <ol>
      <li>Unzip the file into a folder that you keep.</li>
      <li>Open <code>chrome://extensions</code> and turn on Developer mode.</li>
      <li>Choose “Load unpacked” and select the folder.</li>
    </ol>
  </div>
}
