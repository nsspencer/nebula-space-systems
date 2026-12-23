# Public release permission requests

These drafts have not been sent. Keep replies with the corresponding asset version and the date of permission. A refusal or a narrower grant requires a replacement or a narrower release.

## CelesTrak

**Subject — Public use of orbital and environmental data in Orbital Field**

We are preparing a publicly accessible browser application at www.nebulaspacesystems.com. It visualizes satellite orbits and supports engineering studies. Visitors may use it for commercial work, save projects and export tables, images and videos.

We would like to refresh the Active GP CSV, SATCAT, owner codes, EOP and space weather tables using a single scheduled GitHub Actions workflow. It checks for new GP publications, persists polling history, respects source intervals and pauses on refusals. GitHub-hosted runner addresses can be shared. We plan to host compressed snapshots and fallback data for public download on Cloudflare Pages. We combine some labels with GCAT and basic Space-Track data.

May we redistribute these specific files, selections and derived data in this manner, including in user downloads? Please identify any required attribution, restrictions on caching or retention, commercial terms and preferred access method for a scheduled publisher. Please also confirm whether shared runner addresses are acceptable. We would like to resolve permission and access requirements before enabling the service.

## ITU publications

**Subject — Numerical coefficients for a browser implementation of ITU-R P.676-12**

We are preparing Orbital Field, a public web application at www.nebulaspacesystems.com for satellite visualization and mission analysis. It includes a JavaScript implementation of atmospheric gas attenuation. The browser receives the numerical oxygen and water-vapour line parameters in Tables 1 and 2 of ITU-R P.676-12 via ITU-Rpy 0.4.0. We retain the software's MIT license and source attribution. The application does not distribute a copy of the Recommendation itself.

May we include these numerical coefficients in client-side source files for public access, including potential commercial use and user exports of the calculated results? If separate permission is necessary, please identify the applicable terms and how to obtain it. Please advise on the preferred wording for attribution.

## EUMETSAT · optional sectors

**Subject — EUMETView WMS use for live cloud visualization**

We would like to display cloud estimates in a public browser application at www.nebulaspacesystems.com. Each viewer would request EUMETView WMS PNGs from the msg_fes and msg_iodc services for ir108 and clm. A browser worker would use recent observations to estimate cloud movement and shadows. Visitors could export rendered images and videos, including for commercial use.

Can you confirm the data classification and applicable rights for each exact WMS layer at the native update interval and for hourly observations? Please advise on any request limits, browser caching restrictions, preferred endpoints, attribution text and rules for the resulting images and videos. These layers are currently disabled for the public build.
