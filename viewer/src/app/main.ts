// The entry of the viewer. It adds the color tokens and the styles. The page
// builds the layout and starts the features.
import { themeCss } from "#shared/tokens/index.js";

import "./styles/index.css";
import "../pages/viewerPage.js";

const theme = document.createElement("style");
theme.textContent = themeCss();
document.head.prepend(theme);
