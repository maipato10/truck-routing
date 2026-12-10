/** Friendly aliases over the generated OpenAPI types. Never edit schema.gen.ts by hand. */
import type { components } from "./schema.gen";

type Schemas = components["schemas"];

export type TripRequest = Schemas["TripRequestIn"];
export type TripPlan = Schemas["TripPlanOut"];
export type Route = Schemas["RouteOut"];
export type Checkpoint = Schemas["CheckpointOut"];
export type Heatmap = Schemas["HeatmapOut"];
export type Recommendation = Schemas["RecommendationOut"];
export type Elimination = Schemas["EliminationOut"];
export type DepartureSuggestion = Schemas["DepartureSuggestionOut"];
export type MilesByLevel = Schemas["MilesByLevelOut"];
export type Place = Schemas["PlaceOut"];
export type ApiError = Schemas["ErrorOut"];
export type Rules = Schemas["RulesOut"];

export type RiskLevel = Checkpoint["level"];
export type KnownRiskLevel = Exclude<RiskLevel, "unknown">;
export type RouteStatus = Route["status"];
export type CriterionKey = Elimination["criterion"];
export type Condition = keyof Checkpoint["by_condition"];
export type WeatherNeeds = Schemas["WeatherNeedsOut"];
export type BrowserForecasts = Schemas["BrowserForecastsIn"];
export type BrowserSeries = Schemas["BrowserSeriesIn"];
