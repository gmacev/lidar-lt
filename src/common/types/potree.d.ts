/**
 * Type definitions for Potree 2.0
 * Based on actual usage patterns in this project
 */

import {
    Box3,
    Vector3,
    Color,
    WebGLRenderer,
    Camera,
    Matrix4,
    DataTexture,
    Scene,
    Object3D,
} from 'three';

// ============================================================================
// Potree Enums
// ============================================================================

enum PointSizeType {
    FIXED = 0,
    ATTENUATED = 1,
    ADAPTIVE = 2,
}

enum PointShape {
    SQUARE = 0,
    CIRCLE = 1,
    PARABOLOID = 2,
}

enum CameraMode {
    ORTHOGRAPHIC = 0,
    PERSPECTIVE = 1,
    VR = 2,
}

// ============================================================================
// Point Attributes
// ============================================================================

interface PointAttribute {
    name: string;
    numElements: number;
    byteSize: number;
    type: { ordinal: number; name: string; size: number };
    description: string;
    range: [number[], number[]]; // [[minX, minY, minZ], [maxX, maxY, maxZ]]
    initialRange: [number[], number[]];
}

interface PointAttributes {
    attributes: PointAttribute[];
    byteSize: number;
    size: number;
    vectors: unknown[];
}

// ============================================================================
// Point Cloud Geometry (Internal Structures)
// ============================================================================

interface PointCloudOctreeGeometry {
    pointAttributes: PointAttributes;
    boundingBox: Box3;
    offset: Vector3;
    scale: Vector3;
    spacing: number;
    disposed?: boolean;
    loader?: {
        dispose(): void;
    };
}

/** Internal Potree geometry attribute structure */
interface PotreeGeometryAttribute {
    array: Float32Array | Uint8Array | Uint16Array;
    count: number;
    itemSize?: number;
}

/** Internal Potree geometry attributes container */
interface PotreeGeometryAttributes {
    position?: PotreeGeometryAttribute;
    [key: string]: PotreeGeometryAttribute | undefined;
}

/** Internal Potree geometry structure (accessed via geometryNode.geometry) */
export interface PotreeGeometry {
    attributes?: PotreeGeometryAttributes;
}

/** Internal Potree geometry node structure */
interface PotreeGeometryNode {
    name?: string;
    children?: Record<number, PotreeGeometryNode>;
    geometry?: PotreeGeometry;
    boundingBox?: Box3;
}

// ============================================================================
// Material
// ============================================================================

export type GradientStop = [number, Color];

interface PointCloudMaterial {
    localReliefStatus?: 'loading' | 'ready' | 'unavailable';
    uniforms: {
        localReliefMap: { value: DataTexture | null };
        localReliefRange: { value: number };
        localReliefBounds: { value: number[] };
        localReliefGridSize: { value: number[] };
        localReliefReady: { value: number };
        localReliefDetailMap: { value: DataTexture | null };
        localReliefDetailSize: { value: number[] };
        localReliefDetailReady: { value: number };
        localReliefRegionBounds: { value: number[] };
        localReliefRegionSizes: { value: number[] };
        localReliefRegionSlots: { value: number[] };
        localReliefRegionCount: { value: number };
    };
    activeAttributeName: string;
    elevationRange: [number, number];
    intensityRange: [number, number];
    intensityGamma: number;
    intensityBrightness: number;
    gradient: GradientStop[] | null;
    size: number;
    pointSizeType: PointSizeType;
    shape: PointShape;
    needsUpdate: boolean;
    // Attribute filtering support
    ranges: Map<string, [number, number]>;
    setRange(name: string, min: number, max: number): void;
    classification: Record<
        number,
        { visible: boolean; name: string; color: [number, number, number, number] }
    >;
    /** Updates the GPU classification texture after visibility changes */
    recomputeClassification(): void;
    addEventListener?(type: string, listener: () => void): void;
    removeEventListener?(type: string, listener: () => void): void;
}

// ============================================================================
// Point Cloud
// ============================================================================

export interface PointCloud {
    pcoGeometry: PointCloudOctreeGeometry;
    boundingBox: Box3;
    material: PointCloudMaterial;
    position: Vector3;
    scale: Vector3; // Added for Vertical Exaggeration
    name: string;
    visible: boolean;
    // Added for World Space transformation
    matrixWorld: Matrix4;
    updateMatrixWorld(force?: boolean): void;
    // Visible octree nodes (tiles) - each has its own bounding box
    visibleNodes?: Array<{
        boundingBox: Box3;
        name: string;
        geometryNode?: PotreeGeometryNode;
    }>;
    // Internal structure access
    root?: {
        geometryNode?: PotreeGeometryNode;
    };
    profileRequests: ProfileRequest[];
    getPointsInProfile(
        profile: Profile,
        maxDepth: number | null,
        callback: ProfileRequestCallback
    ): ProfileRequest;
}

// ============================================================================
// Scene
// ============================================================================

export interface PotreeScene {
    addPointCloud(pointcloud: PointCloud): void;
    pointclouds: PointCloud[];
    getActiveCamera(): Camera;
    view: {
        position: Vector3;
        yaw: number;
        pitch: number;
        radius: number;
        lookAt(target: Vector3): void;
        getPivot(): Vector3;
    };
    // Measurements
    measurements: Measure[];
    removeMeasurement(measurement: Measure): void;
    removeAllMeasurements(): void;
    // Volumes
    volumes: BoxVolume[];
    addVolume(volume: BoxVolume): void;
    removeVolume(volume: BoxVolume): void;
    // Annotations
    annotations: Annotation;
    addAnnotation(position: [number, number, number] | Vector3, args?: AnnotationArgs): Annotation;
    removeAnnotation(annotation: Annotation): void;
    // Underlying Three.js scene for adding custom objects
    scene: import('three').Scene;
    sceneBG: import('three').Scene;
    profiles: Profile[];
}

// ============================================================================
// Annotations
// ============================================================================

interface AnnotationArgs {
    title?: string;
    description?: string;
    cameraPosition?: [number, number, number] | Vector3;
    cameraTarget?: [number, number, number] | Vector3;
}

export interface Annotation {
    uuid: string;
    position: Vector3;
    title: string;
    description: string;
    visible: boolean;
    cameraPosition?: Vector3;
    cameraTarget?: Vector3;
    children: Annotation[];
    parent: Annotation | null;
    domElement: JQuery<HTMLElement>;
    // Methods
    add(annotation: Annotation): void;
    remove(annotation: Annotation): void;
    traverse(handler: (annotation: Annotation) => boolean | void): void;
    moveHere(camera: Camera): void;
    // Event handling
    addEventListener(type: string, listener: (event: { annotation: Annotation }) => void): void;
    removeEventListener(type: string, listener: (event: { annotation: Annotation }) => void): void;
}

interface AnnotationTool {
    startInsertion(args?: AnnotationArgs): Annotation;
    addEventListener(type: string, listener: (event: { annotation: Annotation }) => void): void;
    removeEventListener(type: string, listener: (event: { annotation: Annotation }) => void): void;
}

// ============================================================================
// Controls
// ============================================================================

interface PotreeControls {
    enabled: boolean;
    pitchLocked: boolean;
    stop?(): void;
    addEventListener(event: string, callback: () => void): void;
}

interface OrbitControls extends PotreeControls {
    invertDrag: boolean;
}

type EarthControls = PotreeControls;
interface MobileMapControls extends PotreeControls {
    doubleTapZoomEnabled: boolean;
}

// ============================================================================
// Viewer
// ============================================================================

export interface PotreeViewer {
    scene: PotreeScene;
    renderer: WebGLRenderer;
    orbitControls: OrbitControls;
    earthControls: EarthControls;
    mobileMapControls: MobileMapControls;
    hybridInputControls?: boolean;
    /** Enables Potree's high-quality splat renderer. */
    useHQ: boolean;
    measuringTool: MeasuringTool;
    inputHandler: { drag: unknown };
    profileTool: ProfileTool;
    volumeTool: VolumeTool;
    annotationTool: AnnotationTool;

    // Setup methods
    setEDLEnabled(enabled: boolean): void;
    setEDLStrength(strength: number): void;
    setEDLRadius(radius: number): void;
    setReliefEnabled(enabled: boolean): void;
    getReliefEnabled(): boolean;
    setReliefStrength(strength: number): void;
    getReliefStrength(): number;
    setReliefRadius(radius: number): void;
    getReliefRadius(): number;
    setReliefAzimuth(azimuth: number): void;
    getReliefAzimuth(): number;
    setFOV(fov: number): void;
    setPointBudget(budget: number): void;
    getPointBudget(): number;
    setBackground(type: string): void;
    setClassificationVisibility(key: number, value: boolean): void;
    loadSkybox(path: string): void;
    setDescription(desc: string): void;

    background: string | null;
    skybox: {
        camera: Camera;
        scene: Scene;
        parent: Object3D;
    } | null;

    addEventListener(type: string, listener: (event?: unknown) => void): void;
    removeEventListener(type: string, listener: (event?: unknown) => void): void;
    setMinNodeSize(size: number): void;
    setControls(controls: PotreeControls): void;
    loadSettingsFromURL(): void;

    // View methods
    fitToScreen(): void;
    setTopView(): void;
    setFrontView(): void;
    setLeftView(): void;
    setRightView(): void;
    setCameraMode(mode: CameraMode): void;
    cameraMode: CameraMode;
    dispose(): void;
}

// ============================================================================
// Measurement Types
// ============================================================================

interface MeasureInsertionOptions {
    showDistances?: boolean;
    showArea?: boolean;
    showAngles?: boolean;
    showCoordinates?: boolean;
    showHeight?: boolean;
    showCircle?: boolean;
    showAzimuth?: boolean;
    showEdges?: boolean;
    closed?: boolean;
    maxMarkers?: number;
    name?: string;
}

interface MeasureEdgeLabel {
    setText(text: string): void;
}

export interface Measure {
    uuid: string;
    name: string;
    points: { position: Vector3 }[];
    showDistances: boolean;
    showArea: boolean;
    showAngles: boolean;
    showCircle: boolean;
    closed: boolean;
    addMarker(position: Vector3): void;
    removeMarker(index: number): void;
    getArea(): number;
    update(): void;
    addEventListener(type: 'marker_moved' | 'marker_dropped', listener: () => void): void;
    removeEventListener(type: 'marker_moved' | 'marker_dropped', listener: () => void): void;
    /** Edge labels shown on measurement lines (e.g., distance labels) */
    edgeLabels?: MeasureEdgeLabel[];
}

interface MeasuringTool {
    measurements: Measure[];
    showLabels: boolean;
    startInsertion(options?: MeasureInsertionOptions): Measure;
}

export interface Profile {
    uuid: string;
    name: string;
    points: Vector3[];
    width: number;
    height: number;
    addMarker(point: Vector3): void;
    removeMarker(index: number): void;
    setPosition(index: number, position: Vector3): void;
    setWidth(width: number): void;
    addEventListener(type: ProfileEventType, listener: (event: ProfileEvent) => void): void;
    removeEventListener(type: ProfileEventType, listener: (event: ProfileEvent) => void): void;
}

type ProfileEventType =
    'marker_added' | 'marker_removed' | 'marker_moved' | 'marker_dropped' | 'width_changed';

interface ProfileEvent {
    type: ProfileEventType;
    profile: Profile;
    index?: number;
    position?: Vector3;
    width?: number;
}

interface ProfileTool {
    profiles: Profile[];
    startInsertion(options?: { width?: number; name?: string }): Profile;
    addEventListener(
        type: 'start_inserting_profile',
        listener: (event: { profile: Profile }) => void
    ): void;
    removeEventListener(
        type: 'start_inserting_profile',
        listener: (event: { profile: Profile }) => void
    ): void;
}

// ============================================================================
// Volume Types
// ============================================================================

export interface BoxVolume {
    uuid: string;
    name: string;
    position: Vector3;
    scale: Vector3;
    clip: boolean;
    visible: boolean;
    showVolumeLabel: boolean;
    getVolume(): number;
    update(): void;
}

interface VolumeInsertionOptions {
    type?: unknown;
    clip?: boolean;
    name?: string;
}

interface VolumeTool {
    startInsertion(options?: VolumeInsertionOptions): BoxVolume;
}

// ============================================================================
// Load Result
// ============================================================================

export interface LoadPointCloudResult {
    pointcloud: PointCloud;
}

type LoadPointCloudCallback = (result: LoadPointCloudResult) => void;

// ============================================================================
// Potree Global
// ============================================================================

interface PickResult {
    location: Vector3;
    distance: number;
    pointcloud?: PointCloud;
    point?: unknown;
}

export interface Potree {
    Viewer: new (container: HTMLElement) => PotreeViewer;
    PointSizeType: typeof PointSizeType;
    PointShape: typeof PointShape;
    loadPointCloud(url: string, name: string, callback: LoadPointCloudCallback): void;
    ProfileRequest: typeof ProfileRequest;
    CameraMode: typeof CameraMode;
    Utils: {
        createBackgroundTexture(width: number, height: number): DataTexture;
        loadSkybox(path: string): {
            camera: Camera;
            scene: Scene;
            parent: Object3D;
        };
        getMousePointCloudIntersection(
            mouse: { x: number; y: number },
            camera: Camera,
            viewer: PotreeViewer,
            pointclouds: PointCloud[],
            params?: { pickClipped?: boolean }
        ): PickResult | null;
    };
}

// ============================================================================
// Global Augmentation
// ============================================================================

// Proj4 type for coordinate transformation
interface Proj4Static {
    (fromProjection: string, toProjection: string, coordinates: [number, number]): [number, number];
    defs(name: string, definition: string): void;
    defs(name: string): unknown;
}

declare global {
    interface WindowEventMap {
        'potree-point-budget-reduced': CustomEvent<{
            previousBudget: number;
            reducedBudget: number;
            budgetReduced?: boolean;
            loadingPaused?: boolean;
            retryDelay?: number;
        }>;
    }

    interface Window {
        Potree: Potree;
        THREE: typeof import('three');
        proj4: Proj4Static;
    }
}

// ============================================================================
// Potree Metadata (from metadata.json)
// ============================================================================

/** Attribute definition from Potree metadata.json */
interface PotreeMetadataAttribute {
    name: string;
    description: string;
    size: number;
    numElements: number;
    elementSize: number;
    type: string;
    min: number[];
    max: number[];
    scale: number[];
    offset: number[];
    histogram?: number[];
}

/** Bounding box structure from metadata.json */
interface PotreeMetadataBoundingBox {
    min: [number, number, number];
    max: [number, number, number];
}

/** Hierarchy info from metadata.json */
interface PotreeMetadataHierarchy {
    firstChunkSize: number;
    stepSize: number;
    depth: number;
}

/** Complete Potree metadata.json structure */
export interface PotreeMetadata {
    version: string;
    name: string;
    description: string;
    points: number;
    projection: string;
    hierarchy: PotreeMetadataHierarchy;
    offset: [number, number, number];
    scale: [number, number, number];
    spacing: number;
    boundingBox: PotreeMetadataBoundingBox;
    encoding: string;
    attributes: PotreeMetadataAttribute[];
}

// ============================================================================
// Profile Request Types
// ============================================================================

interface ProfileDataSegment {
    start: { x: number; y: number; z: number };
    end: { x: number; y: number; z: number };
    length: number;
    points: {
        numPoints: number;
        data: {
            position: Float32Array; // [x, y, z, x, y, z...]
            mileage: Float64Array;
            color?: Uint8Array;
            intensity?: Float32Array;
            classification?: Uint8Array;
        };
    };
}

export interface ProfileRequestEvent {
    request?: ProfileRequest;
    points: {
        segments: ProfileDataSegment[];
        boundingBox?: Box3;
        numPoints?: number;
    };
}

export interface ProfileRequestCallback {
    onProgress: (event: ProfileRequestEvent) => void;
    onFinish: (event?: { request: ProfileRequest }) => void;
    onCancel?: () => void;
    cancel?: () => void; // Helper for internal cleanup
}

export class ProfileRequest {
    constructor(
        pointcloud: PointCloud,
        profile: Profile,
        maxDepth: number,
        callback: ProfileRequestCallback
    );
    cancel(): void;
    update(): void;
    finishLevelThenCancel(): void;
}

declare global {
    var Potree: import('./potree').Potree;
}
