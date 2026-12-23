import type { SceneControlTool } from "@client/applications/ui/scene-controls.d.mts";
import { SceneDarknessAdjuster } from "@module/apps/scene-darkness-adjuster.ts";
import * as R from "remeda";

/** Insert system tool buttons to the control bar */
export const GetSceneControlButtons = {
    listen: (): void => {
        Hooks.on("getSceneControlButtons", (controls) => {
            const scene = canvas.scene;

            // Region Shapes
            const coneTool = controls.regions.tools.cone;
            if ("shapeData" in coneTool && R.isPlainObject(coneTool.shapeData)) {
                coneTool.shapeData.angle = 90;
            }

            // World Clock
            const clockSettings = game.pf2e.settings.worldClock;
            controls.tokens.tools.worldClock = {
                name: "worldClock",
                title: "CONTROLS.WorldClock",
                icon: "fa-solid fa-clock",
                order: Object.keys(controls.tokens.tools).length,
                button: true,
                visible: clockSettings.showClockButton && (game.user.isGM || clockSettings.playersCanView),
                onChange: () => {
                    if (game.pf2e.worldClock.rendered) game.pf2e.worldClock.close();
                    else game.pf2e.worldClock.render({ force: true });
                },
            };

            const lightingControls = controls.lighting;
            const lightingTools = lightingControls.tools;
            if (!lightingTools.day) return;

            // Indicate GM vision is on
            lightingControls.icon =
                game.pf2e.settings.gmVision && game.user.isGM
                    ? "fa-solid fa-lightbulb-cfl-on gm-vision"
                    : "fa-solid fa-lightbulb";

            // Scene darkness adjuster
            const adjusterVisible =
                game.user.isGM && !!scene && !scene.darknessSyncedToTime && !scene.environment.darknessLock;
            const adjusterTool: SceneControlTool = {
                name: "darknessAdjuster",
                title: "CONTROLS.AdjustSceneDarkness",
                icon: "fa-solid fa-circle-half-stroke",
                order: lightingTools.day.order,
                visible: adjusterVisible,
                toggle: true,
                active: false,
                onChange: (): void => {
                    const adjuster = SceneDarknessAdjuster.instance;
                    if (adjuster.rendered) {
                        adjuster.close();
                    } else {
                        adjuster.render({ force: true });
                        game.tooltip.deactivate();
                    }
                },
            };
            if (!adjusterVisible && SceneDarknessAdjuster.instance.rendered) SceneDarknessAdjuster.instance.close();
            if (scene?.darknessSyncedToTime) lightingTools.day.visible = lightingTools.night.visible = false;

            // GM vision
            const gmVisionTool = ((): SceneControlTool => {
                const binding = game.keybindings.actions.get(`${SYSTEM_ID}.gmVision`)?.editable?.[0];
                const gmVisionLabel = _loc("PF2E.Keybinding.GMVision.Label");
                const bindingLabel = binding ? fa.sidebar.apps.ControlsConfig.humanizeBinding(binding) : "";
                const gmVisionIcon = (active = game.pf2e.settings.gmVision): string =>
                    active ? "fa-solid fa-lightbulb-cfl-on" : "fa-solid fa-lightbulb-cfl";
                return {
                    name: "gmVision",
                    title: `${gmVisionLabel} [${bindingLabel}]`,
                    icon: gmVisionIcon(),
                    order: lightingTools.day.order + 1,
                    visible: !!binding && game.user.isGM && !!scene,
                    toggle: true,
                    active: game.pf2e.settings.gmVision,
                    onChange: (): void => {
                        const newStatus = !game.pf2e.settings.gmVision;
                        void game.settings.set(SYSTEM_ID, "gmVision", newStatus);
                        const toggle = ui.controls.control?.tools.gmVision;
                        if (toggle) {
                            toggle.active = newStatus;
                            toggle.icon = gmVisionIcon(newStatus);
                            ui.controls.render();
                        }
                    },
                };
            })();

            const newTools = [adjusterTool, gmVisionTool ?? []].flat();
            const dayOrder = lightingTools.day.order;
            for (const tool of fu.iterateValues(lightingTools)) {
                if (tool.order >= dayOrder) tool.order += newTools.length;
            }
            for (const tool of newTools) {
                lightingTools[tool.name] = tool;
            }
        });
    },
};
