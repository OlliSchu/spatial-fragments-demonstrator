export const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
export const RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";
export const DCTERMS_IDENTIFIER = "http://purl.org/dc/terms/identifier";
export const DCTERMS_TITLE = "http://purl.org/dc/terms/title";
export const BCF = "https://w3id.org/bcfOWL#";
export const BCF_PROJECT = `${BCF}Project`;
export const BCF_REFERENCE_SPACE = `${BCF}referenceSpace`;
export const BCF_HAS_PERSPECTIVE_CAMERA = `${BCF}hasPerspectiveCamera`;
export const BCF_HAS_ORTHOGONAL_CAMERA = `${BCF}hasOrthogonalCamera`;
/**
 * The optics an authored Observation carries.
 *
 * A picture recorded in the field states the lens it was taken with, and
 * those are the same two values BCF requires on a perspective camera. Reading
 * them is what lets a Viewpoint made from an Observation frame the picture the
 * way the camera did, rather than with an invented default.
 */
export const BCF_HAS_FIELD_OF_VIEW = `${BCF}hasFieldOfView`;
export const BCF_HAS_ASPECT_RATIO = `${BCF}hasAspectRatio`;
export const SPOT = "https://w3id.org/spot#";
export const SPOT_ASSET_SPACE = `${SPOT}AssetSpace`;
export const SPOT_DOCUMENT_SPACE = `${SPOT}DocumentSpace`;
export const SPOT_POINT_SPACE = `${SPOT}PointSpace`;
export const SPOT_HORIZONTAL_AREA_SPACE = `${SPOT}HorizontalAreaSpace`;
export const SPOT_VERTICAL_AREA_SPACE = `${SPOT}VerticalAreaSpace`;
export const SPOT_VOLUME_SPACE = `${SPOT}VolumeSpace`;
export const SPOT_REPRESENTS = `${SPOT}represents`;
export const SOSA = "http://www.w3.org/ns/sosa/";
export const SOSA_HAS_RESULT = `${SOSA}hasResult`;
export const SOSA_OBSERVATION = `${SOSA}Observation`;
export const SOSA_SAMPLE = `${SOSA}Sample`;
export const BOT = "https://w3id.org/bot#";
export const BOT_SITE = `${BOT}Site`;
export const BOT_BUILDING = `${BOT}Building`;
export const BOT_STOREY = `${BOT}Storey`;
export const BOT_SPACE = `${BOT}Space`;
export const BOT_ELEMENT = `${BOT}Element`;
export const DCAT_DATASET = "http://www.w3.org/ns/dcat#Dataset";
export const DCAT_DISTRIBUTION = "http://www.w3.org/ns/dcat#distribution";
export const DCAT_MEDIA_TYPE = "http://www.w3.org/ns/dcat#mediaType";
export const DCAT_DOWNLOAD_URL = "http://www.w3.org/ns/dcat#downloadURL";
export const DCAT_ACCESS_URL = "http://www.w3.org/ns/dcat#accessURL";
export const DOT_DAMAGE = "https://w3id.org/dot#Damage";
/**
 * The STEP physical file media type. IFC-SPF is a STEP exchange file, so this
 * is what a distribution of an IFC model carries, and what the gateway serves
 * `.ifc` bytes as.
 */
export const MEDIA_TYPE_IFC = "application/x-step";
