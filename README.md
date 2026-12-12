# HTML Driver

Preview HTML files from Google Drive in a separate Chrome or Firefox tab. You can preview private files as long as you’re signed in to an account with download access.

## Install

[Download and unzip the repository](https://github.com/tommyent/html-driver/archive/refs/heads/main.zip) or clone it. No build step is required.

- **[Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)** — Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the [extension](extension/) folder.
- **[Firefox](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)** — Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select [extension/manifest.json](extension/manifest.json). Repeat after restarting Firefox.

## Preview a page

1. In Google Drive, open the folder containing your page and select one `.html` or `.htm` file.
2. Click **HTML Driver** in your browser’s extensions menu. The preview opens in a new tab.
3. After editing files in Drive, click **Refresh** to load the latest versions.

**Have a file link?** Open it and click **HTML Driver**, or paste the link into the extension’s **Preview** form. For relative paths, choose **Folder**, paste the containing folder’s link, and click **Load folder**.

## Run JavaScript

JavaScript is off by default. For a trusted page, choose **Run scripts… → Run once**. If Drive can’t scan a script, review the filenames and choose **Download and run once** only if you trust every file. **Cancel** keeps scripts off. **Stop scripts** and **Refresh** both clear approval.

## How it works

HTML Driver uses your browser’s Drive session to download the HTML. It looks up relative paths such as `style.css` and `assets/lake.jpg` in the selected folder and its subfolders, then embeds the files in a sandboxed preview. It leaves the originals and sharing settings unchanged.

The static preview can load HTTPS images, stylesheets, and fonts. With scripts enabled, online resources are blocked. Inline and folder scripts can read the page and embedded files. Forms cannot submit in either mode.

**Missing files?** Expand the warning to see the paths. Check spelling, duplicate names, and download access. In Firefox, open `about:addons` → **Extensions → HTML Driver → Permissions and data** and enable both `drive.google.com` for folder listings and `drive.usercontent.google.com` for downloads.
