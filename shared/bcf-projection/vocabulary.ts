const BCF = "https://w3id.org/bcfOWL#";
const SPOT = "https://w3id.org/spot#";
const DCTERMS = "http://purl.org/dc/terms/";
const DCAT = "http://www.w3.org/ns/dcat#";
const FOAF = "http://xmlns.com/foaf/0.1/";
const PROV = "http://www.w3.org/ns/prov#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";

export const RDF_TYPE = `${RDF}type`;
export const RDF_REIFIES = `${RDF}reifies`;

export const RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";

export const BCF_PROJECT = `${BCF}Project`;
export const BCF_TOPIC = `${BCF}Topic`;
export const BCF_COMMENT = `${BCF}Comment`;
export const BCF_VIEWPOINT = `${BCF}Viewpoint`;

export const BCF_HAS_PROJECT = `${BCF}hasProject`;
export const BCF_HAS_TOPIC = `${BCF}hasTopic`;
export const BCF_HAS_VIEWPOINT = `${BCF}hasViewpoint`;
export const BCF_REFERENCE_SPACE = `${BCF}referenceSpace`;
export const BCF_HAS_COMMENT_TEXT = `${BCF}hasCommentText`;
export const BCF_MODIFIED_BY = `${BCF}modifiedBy`;

export const BCF_HAS_INDEX = `${BCF}hasIndex`;
export const BCF_HAS_DUE_DATE = `${BCF}hasDueDate`;
export const BCF_HAS_REFERENCE_LINK = `${BCF}hasReferenceLink`;
export const BCF_HAS_ASSIGNED_TO = `${BCF}hasAssignedTo`;
export const BCF_HAS_TOPIC_TYPE = `${BCF}hasTopicType`;
export const BCF_HAS_TOPIC_STATUS = `${BCF}hasTopicStatus`;
export const BCF_HAS_PRIORITY = `${BCF}hasPriority`;
export const BCF_HAS_STAGE = `${BCF}hasStage`;
export const BCF_HAS_LABELS = `${BCF}hasLabels`;

export const BCF_HAS_PERSPECTIVE_CAMERA = `${BCF}hasPerspectiveCamera`;
export const BCF_HAS_ORTHOGONAL_CAMERA = `${BCF}hasOrthogonalCamera`;
export const BCF_HAS_FIELD_OF_VIEW = `${BCF}hasFieldOfView`;
export const BCF_HAS_VIEW_TO_WORLD_SCALE = `${BCF}hasViewToWorldScale`;
export const BCF_HAS_ASPECT_RATIO = `${BCF}hasAspectRatio`;

export const BCF_HAS_SNAPSHOT = `${BCF}hasSnapshot`;
export const BCF_HAS_LINE = `${BCF}hasLine`;
export const BCF_HAS_START_POINT = `${BCF}hasStartPoint`;
export const BCF_HAS_END_POINT = `${BCF}hasEndPoint`;
export const BCF_HAS_CLIPPING_PLANE = `${BCF}hasClippingPlane`;
export const BCF_HAS_LOCATION = `${BCF}hasLocation`;
export const BCF_HAS_DIRECTION = `${BCF}hasDirection`;
export const BCF_HAS_BITMAP = `${BCF}hasBitmap`;
export const BCF_HAS_BITMAP_IMAGE = `${BCF}hasBitmapImage`;
export const BCF_HAS_NORMAL = `${BCF}hasNormal`;
export const BCF_HAS_UP_VECTOR = `${BCF}hasUpVector`;
export const BCF_HAS_HEIGHT = `${BCF}hasHeight`;

export const BCF_HAS_EXTENSION_SCHEMA = `${BCF}hasExtensionSchema`;
export const BCF_HAS_TYPE_SCHEME = `${BCF}hasTypeScheme`;
export const BCF_HAS_STATUS_SCHEME = `${BCF}hasStatusScheme`;
export const BCF_HAS_LABEL_SCHEME = `${BCF}hasLabelScheme`;
export const BCF_HAS_PRIORITY_SCHEME = `${BCF}hasPriorityScheme`;
export const BCF_HAS_STAGE_SCHEME = `${BCF}hasStageScheme`;
export const BCF_HAS_USER = `${BCF}hasUser`;

export const SPOT_REPRESENTS = `${SPOT}represents`;
export const SPOT_HAS_APPEARANCE = `${SPOT}hasAppearance`;
export const SPOT_APPEARS_IN = `${SPOT}appearsIn`;
export const SPOT_POINT_SPACE = `${SPOT}PointSpace`;

// A BCF camera is a SOSA observation; the pose that locates it is a separate
// spot:PointSpace joined by spot:represents. See data/domhof-6/dataset/graph/scene.ttl.
export const SOSA_OBSERVATION = "http://www.w3.org/ns/sosa/Observation";

export const GOM_HAS_TRANSFORMATION_MATRIX =
  "https://w3id.org/gom#hasTransformationMatrix";

export const DCTERMS_IDENTIFIER = `${DCTERMS}identifier`;
export const DCTERMS_TITLE = `${DCTERMS}title`;
export const DCTERMS_DESCRIPTION = `${DCTERMS}description`;
export const DCTERMS_CREATED = `${DCTERMS}created`;
export const DCTERMS_CREATOR = `${DCTERMS}creator`;

export const DCAT_DISTRIBUTION = `${DCAT}distribution`;
export const DCAT_MEDIA_TYPE = `${DCAT}mediaType`;
export const DCAT_ACCESS_URL = `${DCAT}accessURL`;
export const DCAT_DOWNLOAD_URL = `${DCAT}downloadURL`;
export const DCAT_DATASET = `${DCAT}Dataset`;
export const DCAT_DISTRIBUTION_CLASS = `${DCAT}Distribution`;

export const FOAF_NAME = `${FOAF}name`;

export const PROV_WAS_GENERATED_BY = `${PROV}wasGeneratedBy`;
export const PROV_WAS_REVISION_OF = `${PROV}wasRevisionOf`;
export const PROV_ENDED_AT_TIME = `${PROV}endedAtTime`;
export const PROV_WAS_ASSOCIATED_WITH = `${PROV}wasAssociatedWith`;

// Written only by the mutation pipeline. The projection reads provenance but
// never asserts it, which is why these classes had no constant until now.
export const PROV_ENTITY = `${PROV}Entity`;
export const PROV_ACTIVITY = `${PROV}Activity`;
export const PROV_AGENT = `${PROV}Agent`;
export const PROV_WAS_INVALIDATED_BY = `${PROV}wasInvalidatedBy`;
export const PROV_STARTED_AT_TIME = `${PROV}startedAtTime`;

export const SKOS_PREF_LABEL = `${SKOS}prefLabel`;
export const SKOS_IN_SCHEME = `${SKOS}inScheme`;

export const XSD_DOUBLE = "http://www.w3.org/2001/XMLSchema#double";
export const XSD_INTEGER = "http://www.w3.org/2001/XMLSchema#integer";
export const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";
export const XSD_DATE_TIME = "http://www.w3.org/2001/XMLSchema#dateTime";
export const XSD_BOOLEAN = "http://www.w3.org/2001/XMLSchema#boolean";
export const BCF_POINT_3D = `${BCF}point3D`;
export const BCF_VECTOR_3D = `${BCF}vector3D`;
export const GOM_COLUMN_MAJOR_ARRAY = "https://w3id.org/gom#columnMajorArray";
