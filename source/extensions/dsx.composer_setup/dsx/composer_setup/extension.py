# SPDX-FileCopyrightText: Copyright (c) 2024 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
# SPDX-License-Identifier: LicenseRef-NvidiaProprietary
#
# NVIDIA CORPORATION, its affiliates and licensors retain all intellectual
# property and proprietary rights in and to this material, related
# documentation and any modifications thereto. Any use, reproduction,
# disclosure or distribution of this material and related documentation
# without an express license agreement from NVIDIA CORPORATION or
# its affiliates is strictly prohibited.

"""Composer-mode setup extension.

Restores the main menu bar that ``dsx.setup_extension`` deliberately hides
for the streaming experience.  Mounted only by ``dsx_composer.kit``.

``dsx.setup_extension`` does the hide twice:
  1. Synchronously in ``on_startup`` (line 73 of setup.py).
  2. Again after one frame in ``_delayed_layout`` (line 79).

So we wait several frames before flipping it back, then keep verifying for a
short window in case anything else nudges it.
"""

import asyncio

import carb
import omni.ext
import omni.kit.app
from omni.kit.mainwindow import get_main_window


__all__ = ["ComposerSetupExtension"]


# Keep the menu bar visible for a few seconds after startup, in case some other
# extension (or a re-entrant layout load) tries to hide it again.
_GUARD_DURATION_FRAMES = 600   # ~10 seconds at 60 fps
_INITIAL_DELAY_FRAMES = 10     # >> the 1-frame delay in dsx.setup_extension._delayed_layout


class ComposerSetupExtension(omni.ext.IExt):
    def on_startup(self, ext_id: str) -> None:
        carb.log_info("[dsx.composer_setup] starting; will restore main menu bar")
        self._task = asyncio.ensure_future(self._restore_menu_bar())

    def on_shutdown(self) -> None:
        if hasattr(self, "_task") and self._task and not self._task.done():
            self._task.cancel()
            self._task = None

    async def _restore_menu_bar(self) -> None:
        app = omni.kit.app.get_app()

        # Wait long enough that dsx.setup_extension._delayed_layout has run
        # both of its `main_menu_bar.visible = False` lines.
        for _ in range(_INITIAL_DELAY_FRAMES):
            await app.next_update_async()

        try:
            main_menu_bar = get_main_window().get_main_menu_bar()
        except Exception as e:
            carb.log_warn(f"[dsx.composer_setup] cannot get main menu bar: {e}")
            return

        if not main_menu_bar.visible:
            main_menu_bar.visible = True
            carb.log_info("[dsx.composer_setup] main menu bar restored")

        # Guard for a few seconds: if anything tries to hide it again, undo.
        for _ in range(_GUARD_DURATION_FRAMES):
            if not main_menu_bar.visible:
                main_menu_bar.visible = True
            await app.next_update_async()

        carb.log_info("[dsx.composer_setup] guard window finished")
