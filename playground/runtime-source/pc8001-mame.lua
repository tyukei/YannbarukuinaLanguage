-- Boot the PC-8001 ROM, type a downloaded BASIC loader, and inspect text VRAM.
local machine = manager.machine
local keyboard = machine.natkeyboard
local memory = machine.devices[":z80"].spaces["program"]
local file = assert(io.open(assert(os.getenv("PC8001_LOADER")), "rb"))
local loader = file:read("*a"):gsub("\r\n", "\r")
file:close()
local expected = assert(os.getenv("PC8001_EXPECT"))
local stage, finished = 0, 0

local function visibleRows()
    local rows = {}
    -- WIDTH 80 gives 80 character bytes followed by 40 attribute bytes.
    for y = 0, 18 do
        local row = {}
        for x = 0, 79 do
            local byte = memory:read_u8(0xf300 + y * 120 + x)
            row[#row + 1] = byte >= 32 and byte < 127 and string.char(byte) or " "
        end
        rows[#rows + 1] = table.concat(row):gsub(" +$", "")
    end
    return rows
end

emu.register_frame_done(function()
    local seconds = machine.time:as_double()
    if stage == 0 and seconds > 3 then
        keyboard:post("WIDTH 80\rNEW\r" .. loader .. "RUN\r")
        stage = 1
    elseif stage == 1 and not keyboard.is_posting then
        finished = seconds
        stage = 2
    elseif stage == 2 and seconds > finished + 1 then
        local rows = visibleRows()
        for index, row in ipairs(rows) do
            if row == "RUN" then
                local output = {}
                for i = index + 1, #rows do
                    if rows[i] == "Ok" then
                        local actual = table.concat(output, "|")
                        if actual == expected then
                            print("PC8001 PASS: " .. actual)
                            machine:exit()
                            stage = 3
                            return
                        end
                        break
                    end
                    output[#output + 1] = rows[i]
                end
            end
        end
        if seconds > finished + 60 then
            print("PC8001 FAIL:\n" .. table.concat(rows, "\n"))
            machine:exit()
            stage = 3
        end
    end
end)
