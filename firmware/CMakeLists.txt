cmake_minimum_required(VERSION 3.20.0)
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(pockettap C)

target_sources(app PRIVATE
  src/main.c
  src/battery.c
  src/battery_level.c
  src/button.c
  src/gesture.c
  src/hid.c
  src/led.c
  src/maintenance.c
  src/prefs.c
  src/prefs_service.c
  src/remote.c
  src/store.c
)

if(CONFIG_BOARD_NRF52_BSIM)
  target_sources(app PRIVATE src/sys_bsim.c)
else()
  target_sources(app PRIVATE src/sys.c)
endif()

target_link_libraries(app PRIVATE MCUBOOT_BOOTUTIL)

# Nur hid.c schaut in Zephyrs Bluetooth-Interna (conn_internal.h)
set_source_files_properties(src/hid.c PROPERTIES INCLUDE_DIRECTORIES
  ${ZEPHYR_BASE}/subsys/bluetooth/host)
