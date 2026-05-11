import { useEffect, useRef } from "react"
import { Item, ItemMedia, ItemContent, ItemActions } from "../../ui/item"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../ui/tabs"
import { Label } from "../../ui/label"
import { Button } from "../../ui/button"
import { ZapIcon, SquareActivityIcon, ThermometerIcon, Volume2Icon } from "lucide-react"
import { SIMULATION_OPTIONS } from "@/data/options"
import { useSimulation, SimulationPanel as SimulationPanelType } from "@/context/SimulationContext"
import { useUI } from "@/context/UIContext"
import { useSavePreference } from "@/hooks/useSavePreference"
import { switchCamera, switchVisibility, setPrimAttribute, syncAgentState } from "@/streamMessages"
import SimulationPic from "./simulation.png"
import PowerFailureTest from "./PowerFailureTest"


// The Simulation Panel component provides a user interface for selecting and configuring different types of simulations, such as thermal and electrical simulations.
// It allows users to choose specific zones, operations, and variables related to the selected simulation type.
// The panel is turned off by default and can be toggled on via the toolbar.
// State is now managed via SimulationContext to allow AI Agent control.

// ─── Thermal CFD Constants ──────────────────────────────────────────────────
const CFD_CAMERA_PATH = "/World/interactive_cameras/cfd_camera"
const CFD_LAYER_ROOT = "/World/CFD_Layer"
const CFD_LAYER_PATH = "/World/CFD_Layer/NV_DC_DS9_GB300_SinglePOD/CAE/IndeXVolume_Elements"
const LOAD_LEVEL_PRIM = "/World/CFD_Layer/NV_DC_DS9_GB300_SinglePOD/CAE/IndeXVolume_Elements/Materials/DCDTMaterial/VolumeShader"
const LOAD_LEVEL_ATTR = "inputs:load_level"

// ─── Electrical Constants ───────────────────────────────────────────────────
const RPP_CAMERA_PATH = "/World/interactive_cameras/rpp_cameras"
const DEFAULT_CAMERA_PATH = "/World/interactive_cameras/camera_int_datahall_01"

// ─── Acoustic Constants (Module 7 capstone Option A) ────────────────────────
// Mirrors the Thermal pattern: a layer root we toggle visibility on, plus a
// shader prim path that carries the slider-driven `inputs:noise_level`.
// The noise field comes from `<content_pack>/simulation/acoustic_layer.usda`
// which is payload-referenced from `DSX_Main_BP.usda` at /World/Acoustic_Layer.
const ACOUSTIC_LAYER_ROOT = "/World/Acoustic_Layer"
const NOISE_LEVEL_PRIM = "/World/Acoustic_Layer/Acoustic_Volume/Materials/AcousticMaterial/NoiseShader"
const NOISE_LEVEL_ATTR = "inputs:noise_level"

const SimulationPanel = () => {
    // Get simulation state from context (allows AI Agent to control these values)
    const {
        activeSimulationTab,
        setActiveSimulationTab,
        thermalZone,
        thermalVariable,
        thermalHeatLoad,
        setThermalHeatLoad,
        thermalIsRunning,
        setThermalIsRunning,
        acousticNoiseLevel,
        setAcousticNoiseLevel,
        acousticIsRunning,
        setAcousticIsRunning,
    } = useSimulation()

    // UI context — controls whether the globe or USD stream is visible
    const { state, dispatch } = useUI();

    // Track savedCamera via ref so the unmount cleanup always has the latest value
    const savedCameraRef = useRef(state.savedCamera);
    useEffect(() => { savedCameraRef.current = state.savedCamera; });

    // On unmount, restore the user's previously selected camera
    useEffect(() => {
        return () => {
            const cam = savedCameraRef.current;
            if (cam) {
                switchCamera(`/World/interactive_cameras/${cam}`);
            }
        };
    }, []);

    // Custom hook for saving preferences (handles authentication and API calls)
    const savePreference = useSavePreference();

    useEffect(() => {
        if (activeSimulationTab === 'thermal' && thermalZone === 'Data Hall') {
            dispatch({ type: "SET_ACTIVE_CONFIG_MODE", activeConfigMode: "gpu" });
            switchCamera(CFD_CAMERA_PATH);
        } else if (activeSimulationTab === 'electrical') {
            dispatch({ type: "SET_ACTIVE_CONFIG_MODE", activeConfigMode: "gpu" });
            switchCamera(RPP_CAMERA_PATH);
        } else if (activeSimulationTab === 'acoustic') {
            dispatch({ type: "SET_ACTIVE_CONFIG_MODE", activeConfigMode: "gpu" });
            switchCamera(CFD_CAMERA_PATH);
        } else {
            if (thermalIsRunning) {
                setThermalIsRunning(false);
                switchVisibility(CFD_LAYER_PATH, false);
                switchVisibility(CFD_LAYER_ROOT, false);
            }
            switchCamera(DEFAULT_CAMERA_PATH);
        }
        // Hide the acoustic overlay whenever we leave the acoustic tab —
        // mirrors the thermal cleanup above so leftover prims don't linger.
        if (activeSimulationTab !== 'acoustic' && acousticIsRunning) {
            setAcousticIsRunning(false);
            switchVisibility(ACOUSTIC_LAYER_ROOT, false);
        }
    }, [activeSimulationTab, thermalZone, dispatch]);

    // Sync simulation state to agent backend so it stays aware of UI changes
    useEffect(() => {
        syncAgentState({
            active_simulation: activeSimulationTab,
            thermal_is_running: thermalIsRunning,
            thermal_zone: thermalZone,
            thermal_variable: thermalVariable,
            acoustic_is_running: acousticIsRunning,
            noise_level: acousticNoiseLevel,
        });
    }, [activeSimulationTab, thermalIsRunning, thermalZone, thermalVariable, acousticIsRunning, acousticNoiseLevel]);

    // Handler for simulation tab change
    const handleSimulationTabChange = (tab: SimulationPanelType) => {
        setActiveSimulationTab(tab);
        savePreference({ simulation_tab: tab });
    };

    // Real-time slider handler — sends attribute update on every tick
    const handleThermalHeatLoadChange = (value: number) => {
        setThermalHeatLoad(value);
        setPrimAttribute(LOAD_LEVEL_PRIM, LOAD_LEVEL_ATTR, value);
        syncAgentState({ heat_load: value });
    };

    // Start/Stop handler — toggles visibility of /World/CFD_Layer and the IndeX volume prim.
    // Both the parent layer root and the child volume prim must be made visible;
    // toggling only the child leaves it hidden when the parent is invisible.
    const handleThermalStartStop = (running: boolean) => {
        setThermalIsRunning(running);
        switchVisibility(CFD_LAYER_ROOT, running);
        switchVisibility(CFD_LAYER_PATH, running);
        if (running) {
            switchCamera(CFD_CAMERA_PATH);
            setPrimAttribute(LOAD_LEVEL_PRIM, LOAD_LEVEL_ATTR, thermalHeatLoad);
        }
    };

    // Real-time slider handler for acoustic noise — same pattern as thermal:
    // every tick fires a setAttribute over WebRTC.  Manager logs:
    //   [attribute] Setting /World/Acoustic_Layer/.../inputs:noise_level = N
    //
    // The capstone (DSX_COURSE.md §7) only requires that log line.  We also
    // drive `inputs:opacity` so there's a subtle visual cue — the cube
    // gradually solidifies as noise rises, from ghostly (0.25) to mostly
    // opaque (0.85).  We use `opacity` rather than OmniPBR's
    // `emissive_intensity` because the latter gets baked into the MDL shader
    // binary at material load time and ignores subsequent attribute updates;
    // UsdPreviewSurface's `opacity` is a plain float that propagates per tick.
    const noiseToOpacity = (value: number) => 0.25 + (value / 100) * 0.6;

    const handleNoiseLevelChange = (value: number) => {
        setAcousticNoiseLevel(value);
        setPrimAttribute(NOISE_LEVEL_PRIM, NOISE_LEVEL_ATTR, value);
        setPrimAttribute(NOISE_LEVEL_PRIM, "inputs:opacity", noiseToOpacity(value));
        syncAgentState({ noise_level: value });
    };

    const handleAcousticStartStop = (running: boolean) => {
        setAcousticIsRunning(running);
        switchVisibility(ACOUSTIC_LAYER_ROOT, running);
        if (running) {
            switchCamera(CFD_CAMERA_PATH);
            setPrimAttribute(NOISE_LEVEL_PRIM, NOISE_LEVEL_ATTR, acousticNoiseLevel);
            setPrimAttribute(NOISE_LEVEL_PRIM, "inputs:opacity", noiseToOpacity(acousticNoiseLevel));
        }
    };

    return (
        <Item className="w-full bg-panel flex items-start min-h-[260px] h-auto pointer-events-auto">
            <div className='p-3 bg-panel-title rounded-lg'>
                <SquareActivityIcon />
                <span className='text-lg text-white font-semibold tracking-wide [writing-mode:vertical-rl] rotate-180 mx-2'>
                    Simulations
                </span>
            </div>
            <ItemMedia />
            <ItemContent className='h-full'>
                <Tabs value={activeSimulationTab} onValueChange={(value) => handleSimulationTabChange(value as SimulationPanelType)}>
                    <div className='inline-flex gap-4 justify-between'>
                        <TabsList className='w-full'>
                            <TabsTrigger value='thermal'><ThermometerIcon className="text-[#76B900]" />Thermal</TabsTrigger>
                            <TabsTrigger value='electrical'><ZapIcon className="text-[#76B900]" />Electrical</TabsTrigger>
                            <TabsTrigger value='acoustic'><Volume2Icon className="text-[#76B900]" />Acoustic</TabsTrigger>
                        </TabsList>
                    </div>
                    {/* Thermal Tab Content*/}
                    <TabsContent value='thermal'>
                        {/* Heat Load Slider */}
                        <div className="flex items-center gap-3 mt-4">
                            <Label className="shrink-0 mb-0">Heat Load</Label>
                            <input
                                type="range"
                                min={40}
                                max={100}
                                value={thermalHeatLoad}
                                onChange={(e) => handleThermalHeatLoadChange(Number(e.target.value))}
                                className="flex-1 h-1.5 accent-primary cursor-pointer"
                            />
                            <span className="text-sm w-[40px] text-right tabular-nums">{thermalHeatLoad}%</span>
                        </div>
                        {/* Start / Stop Button */}
                        <div className="flex justify-center mt-4">
                            {!thermalIsRunning ? (
                                <Button size="sm" variant="outline" onClick={() => handleThermalStartStop(true)}>
                                    Begin Test
                                </Button>
                            ) : (
                                <Button size="sm" variant="destructive" onClick={() => handleThermalStartStop(false)}>
                                    Stop Test
                                </Button>
                            )}
                        </div>
                        <div className="flex justify-between items-center mt-4 font-bold">
                            <span>{SIMULATION_OPTIONS.thermal.variables[thermalVariable].start}</span>
                            <span>{SIMULATION_OPTIONS.thermal.variables[thermalVariable].end}</span>
                        </div>
                        <img className="w-full h-[24px]" src={SimulationPic} />
                    </TabsContent>
                    {/* Electrical Tab Content — Power Failure Test */}
                    <TabsContent value='electrical'>
                        <PowerFailureTest />
                    </TabsContent>
                    {/* Acoustic Tab Content (Module 7 capstone Option A) — fake noise field */}
                    <TabsContent value='acoustic'>
                        {/* Noise Level Slider */}
                        <div className="flex items-center gap-3 mt-4">
                            <Label className="shrink-0 mb-0">Noise Level</Label>
                            <input
                                type="range"
                                min={0}
                                max={100}
                                value={acousticNoiseLevel}
                                onChange={(e) => handleNoiseLevelChange(Number(e.target.value))}
                                className="flex-1 h-1.5 accent-primary cursor-pointer"
                            />
                            <span className="text-sm w-[40px] text-right tabular-nums">{acousticNoiseLevel}%</span>
                        </div>
                        {/* Start / Stop Button */}
                        <div className="flex justify-center mt-4">
                            {!acousticIsRunning ? (
                                <Button size="sm" variant="outline" onClick={() => handleAcousticStartStop(true)}>
                                    Begin Test
                                </Button>
                            ) : (
                                <Button size="sm" variant="destructive" onClick={() => handleAcousticStartStop(false)}>
                                    Stop Test
                                </Button>
                            )}
                        </div>
                        <div className="flex justify-between items-center mt-4 font-bold">
                            <span>{SIMULATION_OPTIONS.acoustic.variables.Noise.start}</span>
                            <span>{SIMULATION_OPTIONS.acoustic.variables.Noise.end}</span>
                        </div>
                    </TabsContent>
                </Tabs>
            </ItemContent>
            <ItemActions />
        </Item>
    )
}

export default SimulationPanel