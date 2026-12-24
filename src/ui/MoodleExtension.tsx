import { ButtonLink, Row, Stack } from './kit'
/** The extension is not in the Chrome store, so it is loaded by hand. The zip is made by scripts/pack-extension.mjs. */
export function MoodleExtension() {
  return <Stack>
    <p><b>Moodle:</b> open a course, click the extension and choose the files. They go straight into your course, without a zip.</p>
    <p><b>YouTube and arXiv:</b> on a video or a paper, one click saves it in your <a href="#/inbox">inbox</a>. You make a course from it when you want to. Other websites work too.</p>
    <p className="fine">For Chrome on a computer.</p>
    <Row><ButtonLink href="/akademiq-moodle-extension.zip" download="akademiq-moodle-extension.zip">Chrome Extension (Moodle, YouTube, arXiv)</ButtonLink></Row>
    <ol className="steps">
      <li>Unzip the file into a folder that you keep.</li>
      <li>Open <code>chrome://extensions</code> and turn on Developer mode.</li>
      <li>Choose “Load unpacked” and select the folder.</li>
    </ol>
    <p className="fine">Do you have an older version? Replace the files in its folder and press the reload button of the extension.</p>
  </Stack>
}
