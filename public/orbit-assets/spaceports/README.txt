NEBULA SPACE SYSTEMS   /   LAUNCH SITES

Open sites.geojson in a GIS or read it as a GeoJSON FeatureCollection.
Each feature has an approximate WGS84 point [longitude, latitude] in degrees.
The sites.csv file contains the same positions for spreadsheet import.
The model property gives a GLB filename relative to the GeoJSON file.
The 3D models use glTF 2.0 in meters, +X east, +Y up, +Z south, with grade
at Y=0. Each is a self-contained vertex-colored mesh. Place the origin at
the feature point on the surface. Dimensions, layouts and architecture are
illustrations. The viewer adds local ground and vegetation separately.
No individual pad locations or surveyed geometry are provided.

COVERAGE
Data snapshot date is in the updated field. Counts cover the published GCAT
orbital and deep-space successes and failures (OS, OF, DS, DF and numeric
variants). They count flights, including unsuccessful attempts, regardless of
payload count. They exclude suborbital launches, preflight accidents and
aborts. Historic names and management periods at one location are combined.
The codes property retains the source identifiers, including uncertain codes.
Locations are rounded to two decimals at most. Some catalog entries are much
coarser. A sea marker represents an area, not the current location of a ship.
Air launches are plotted at the aircraft departure location.

type is the main location category. modes includes both Land and Air for
sites used in both roles. airDepartures is a subset of attempts. first and
last are years. Recent means at least one qualifying attempt since 2020.
Earlier means the last one was before 2020. New denotes selected developing
orbital projects with no such attempts in the snapshot. These categories do
not establish present availability, approval or a schedule of future launches.
The developing projects are a selection, not an exhaustive list of proposals.

SOURCES
Adapted from Jonathan C. McDowell, General Catalog of Artificial Space Objects.
https://planet4589.org/space/gcat/
https://planet4589.org/space/gcat/tsv/tables/sites.tsv
https://planet4589.org/space/gcat/tsv/launch/launch.tsv
Creative Commons Attribution 4.0
https://creativecommons.org/licenses/by/4.0/

The catalog combines historical aliases, aggregates counts and years, rounds
locations, and adds labels, project records, classes and model references.
The source property links to GCAT documentation or to the project operator
or regulator for the added sites. SaxaVord and Kulasekarapattinam have
approximate project-area markers added outside the GCAT site table.
https://www.gov.uk/government/publications/brochure-a-guide-to-the-uks-commercial-spaceports/a-guide-to-the-uks-commercial-spaceports
https://www.aerovia.org/facilities/kulasekarapatnam-spaceport

The original illustrative 3D miniatures were made for Nebula Space Systems.
