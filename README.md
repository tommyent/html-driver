# HTML Driver

Select an HTML file inside its Google Drive folder and click **HTML Driver**. For a direct file link, choose **Folder** in the preview and paste the containing folder’s link.

- **Chrome** — Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select [extension/](extension/).
- **Firefox** — Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select [extension/manifest.json](extension/manifest.json). Reload it after restarting Firefox.

Images, stylesheets and fonts can come from the folder, its subfolders or HTTPS. **Run scripts…** runs trusted scripts in isolation with online resources blocked. If Drive can’t scan a script, check the filenames before choosing **Download and run once**. Refresh turns scripts off. Forms cannot submit.
