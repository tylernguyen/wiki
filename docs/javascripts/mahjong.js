/*
 * pymdownx-mahjong paifu viewer.
 *
 * Steps through a tenhou log rendered by a `mahjong` block with a `paifu:` option. Python
 * replays the log into steps; this script draws each step's table with the same markup as
 * MahjongRenderer.render_board (renderer.py), which tests/test_paifu_js.py keeps in step.
 */
(function () {
    "use strict";

    var SEAT_WINDS = ["east", "south", "west", "north"];
    var OPPONENT_SEATS = ["shimo", "toimen", "kami"];
    var POSITIONS = ["self", "shimo", "toimen", "kami"];
    var MAX_DORA_INDICATORS = 5;
    var DISCARD_ROW_SIZE = 6;
    var STICKS = [
        ["riichi", "1000", "Riichi sticks"],
        ["honba", "100", "Honba"],
    ];
    var SEAT_WIND_KANJI = { east: "東", south: "南", west: "西", north: "北" };
    var ROUND_NUMBER_KANJI = { 1: "一", 2: "二", 3: "三", 4: "四" };
    var PLAYER_NAMES = {
        self: "Bottom player",
        shimo: "Shimocha (right)",
        toimen: "Toimen (across)",
        kami: "Kamicha (left)",
    };
    // A player in a score's gap card, when they have no name.
    var GAP_NAMES = { self: "Bottom player", shimo: "Shimocha", toimen: "Toimen", kami: "Kamicha" };
    // A swipe across the board: how far (px) and how quick (ms) it must be to take a step.
    var SWIPE_DISTANCE = 40;
    var SWIPE_TIME = 800;
    var STICK_WIDTH = 72;
    var STICK_HEIGHT = 9;
    var ROUND_MARKERS = { east: "East", south: "South" };
    var MARKER_WIDTH = 45;
    var MARKER_HEIGHT = 30;
    var TILE_WIDTH = 45;
    var TILE_HEIGHT = 60;
    var MELD_NAMES = {
        chi: "Chi",
        pon: "Pon",
        kan_open: "Open kan",
        kan_closed: "Closed kan",
        kan_added: "Added kan",
    };
    var SOURCE_NAMES = { "<": "from left", "^": "from across", ">": "from right" };

    var BACK_TILE_HTML =
        '<span class="mahjong-tile mahjong-tile-back" role="img" ' +
        'aria-label="Face-down tile" title="Face-down tile"></span>';
    var STANDING_BACK_TILE_HTML =
        '<span class="mahjong-tile mahjong-tile-back mahjong-tile-standing" role="img" ' +
        'aria-label="Face-down tile" title="Face-down tile"></span>';
    var WALL_BACK_TILE_HTML = '<span class="mahjong-tile mahjong-tile-back" aria-hidden="true"></span>';

    /* Escape text as Python's html.escape(text, quote=True) does. */
    function escapeHtml(text) {
        return String(text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#x27;");
    }

    function capitalize(text) {
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    function withCommas(number) {
        return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }

    function use(asset, theme, width, height) {
        return (
            '<svg width="' + (width || TILE_WIDTH) + '" height="' + (height || TILE_HEIGHT) +
            '" aria-hidden="true" focusable="false"><use xlink:href="#mj-' + theme + "-" + asset + '"/></svg>'
        );
    }

    /* A tile from a step's token: markers (r rotated, a added, t tsumogiri, c called), then notation. */
    function parseToken(token) {
        var markers = token.slice(0, -2);
        return {
            notation: token.slice(-2),
            back: false,
            rotated: markers.indexOf("r") >= 0,
            added: markers.indexOf("a") >= 0,
            tsumogiri: markers.indexOf("t") >= 0,
            called: markers.indexOf("c") >= 0,
        };
    }

    function backTile() {
        return { notation: "0", back: true, rotated: false, added: false, tsumogiri: false, called: false };
    }

    /* Draws boards. With the auto theme, ``scheme`` ("light" or "dark") draws only that scheme's
       tile artwork: the browser builds every <use>'s copy of its symbol, even one the CSS hides, so
       both would make each redraw take over twice as long. Without it, tiles carry both, as
       MahjongRenderer draws them. */
    function Board(options, scheme) {
        this.theme = options.theme;
        this.kanStyle = options.kan;
        this.tableClass = options.table;
        this.tileNames = options.tiles; // each tile's accessible name, by its notation
        this.scheme = scheme || null;
    }

    Board.prototype.markerClasses = function (tile) {
        var classes = [];
        if (tile.rotated) classes.push("mahjong-tile-rotated");
        if (tile.added) classes.push("mahjong-tile-added");
        if (tile.tsumogiri) classes.push("mahjong-tile-tsumogiri");
        if (tile.called) classes.push("mahjong-tile-called");
        return classes;
    };

    Board.prototype.tile = function (tile, note, standing) {
        note = note || "";
        if (tile.back) {
            if (!note) return standing ? STANDING_BACK_TILE_HTML : BACK_TILE_HTML;
            var backClasses = ["mahjong-tile", "mahjong-tile-back"].concat(this.markerClasses(tile)).join(" ");
            var backLabel = "Face-down tile" + note;
            return '<span class="' + backClasses + '" role="img" aria-label="' + backLabel + '" title="' + backLabel + '"></span>';
        }
        var name = this.tileNames[tile.notation];
        if (!name) {
            return (
                '<span class="mahjong-tile mahjong-tile-unknown" data-tile="' + escapeHtml(tile.notation) +
                '" role="img" aria-label="Unknown tile">?</span>'
            );
        }
        var classes = ["mahjong-tile"].concat(this.markerClasses(tile));
        if (this.theme === "light" || this.theme === "dark") classes.push("mahjong-theme-" + this.theme);
        var label = escapeHtml(name + note);
        var svg = this.theme === "auto" ? "" : use(tile.notation, this.theme);
        if (this.theme === "auto" && this.scheme !== "dark") {
            svg += '<span class="mahjong-tile-light">' + use(tile.notation, "light") + "</span>";
        }
        if (this.theme === "auto" && this.scheme !== "light") {
            svg += '<span class="mahjong-tile-dark">' + use(tile.notation, "dark") + "</span>";
        }
        return (
            '<span class="' + classes.join(" ") + '" data-tile="' + tile.notation + '" role="img" ' +
            'aria-label="' + label + '" title="' + label + '">' + svg + "</span>"
        );
    };

    Board.prototype.backRun = function (count, standing) {
        if (count === 1) return [standing ? STANDING_BACK_TILE_HTML : BACK_TILE_HTML];
        var classes = "mahjong-tile mahjong-tile-back" + (standing ? " mahjong-tile-standing" : "");
        var label = count + " face-down tiles";
        var parts = ['<span class="' + classes + '" role="img" aria-label="' + label + '" title="' + label + '"></span>'];
        for (var i = 1; i < count; i++) {
            parts.push('<span class="' + classes + '" aria-hidden="true" title="' + label + '"></span>');
        }
        return parts;
    };

    Board.prototype.closedTiles = function (tiles, standing) {
        var parts = [];
        var i = 0;
        while (i < tiles.length) {
            if (tiles[i].back) {
                var run = 0;
                while (i < tiles.length && tiles[i].back) {
                    run++;
                    i++;
                }
                parts = parts.concat(this.backRun(run, standing));
            } else {
                parts.push(this.tile(tiles[i], "", standing));
                i++;
            }
        }
        return parts;
    };

    function discardNote(tile) {
        var notes = [];
        if (tile.rotated) notes.push("riichi");
        if (tile.tsumogiri) notes.push("tsumogiri");
        if (tile.called) notes.push("called");
        return notes.length ? " (" + notes.join(", ") + ")" : "";
    }

    function meldNote(tile) {
        if (tile.added) return " (added)";
        return tile.rotated ? " (called)" : "";
    }

    Board.prototype.discards = function (tiles) {
        var parts = ['<div class="mahjong-discards" role="group" aria-label="Discards">'];
        for (var start = 0; start < tiles.length; start += DISCARD_ROW_SIZE) {
            var row = start < 2 * DISCARD_ROW_SIZE ? tiles.slice(start, start + DISCARD_ROW_SIZE) : tiles.slice(start);
            parts.push('<div class="mahjong-discard-row">');
            for (var i = 0; i < row.length; i++) parts.push(this.tile(row[i], discardNote(row[i])));
            parts.push("</div>");
            if (start >= 2 * DISCARD_ROW_SIZE) break;
        }
        parts.push("</div>");
        return parts;
    };

    Board.prototype.meld = function (meld) {
        var self = this;
        var state = meld.type === "kan_closed" ? "closed" : "open";
        var label = [MELD_NAMES[meld.type], SOURCE_NAMES[meld.source]].filter(Boolean).join(" ");
        var parts = ['<span class="mahjong-meld mahjong-meld-' + state + '" role="group" aria-label="' + label + '">'];
        var tiles = meld.tiles;
        if (meld.type === "kan_added") {
            var t = tiles.map(function (tile) {
                return self.tile(tile, meldNote(tile));
            });
            var stack = '<span class="mahjong-tile-stack">';
            if (tiles[0].rotated) parts.push(stack, t[3], t[0], "</span>", t[1], t[2]);
            else if (tiles[2].rotated) parts.push(t[0], t[1], stack, t[3], t[2], "</span>");
            else parts.push(t[0], stack, t[3], t[1], "</span>", t[2]);
        } else if (meld.type === "kan_closed") {
            // Red fives first, so they show among the two face-up tiles.
            var fronts = tiles
                .slice()
                .sort(function (a, b) {
                    return (a.notation[0] !== "0") - (b.notation[0] !== "0");
                })
                .slice(0, 2)
                .map(function (tile) {
                    return self.tile(tile);
                });
            if (this.kanStyle === "inner") parts.push(fronts[0], BACK_TILE_HTML, BACK_TILE_HTML, fronts[1]);
            else parts.push(BACK_TILE_HTML, fronts[0], fronts[1], BACK_TILE_HTML);
        } else {
            tiles.forEach(function (tile) {
                parts.push(self.tile(tile, meldNote(tile)));
            });
        }
        parts.push("</span>");
        return parts.join("");
    };

    Board.prototype.handRow = function (hand, standing) {
        var self = this;
        var parts = ['<div class="mahjong-hand-row">'];
        var groupAttrs = hand.closed.length ? ' role="group" aria-label="Hand"' : "";
        parts.push('<div class="mahjong-hand-left"' + groupAttrs + ">", '<div class="mahjong-tiles">');
        parts = parts.concat(this.closedTiles(hand.closed, standing));
        parts.push("</div>", "</div>");
        if (hand.draw) {
            parts.push(
                '<div class="mahjong-hand-draw" role="group" aria-label="Draw">',
                '<div class="mahjong-tiles">',
                this.tile(hand.draw, "", standing),
                "</div>",
                "</div>"
            );
        }
        if (hand.melds.length) {
            parts.push('<div class="mahjong-hand-melds">', '<div class="mahjong-tiles">');
            hand.melds.forEach(function (meld) {
                parts.push(self.meld(meld));
            });
            parts.push("</div>", "</div>");
        }
        parts.push("</div>");
        return parts;
    };

    function scoreDigits(score, signed) {
        var sign = score < 0 ? "-" : signed ? (score ? "+" : "±") : "";
        var digits = withCommas(Math.abs(score));
        var thousands, hundreds;
        if (Math.abs(score) < 1000) {
            thousands = "";
            hundreds = sign + digits;
        } else {
            thousands = sign + digits.slice(0, -4);
            hundreds = digits.slice(-4);
        }
        var parts = [];
        if (thousands) parts.push('<span class="mahjong-score-thousands">' + thousands + "</span>");
        parts.push('<span class="mahjong-score-hundreds">' + hundreds + "</span>");
        return parts.join("");
    }

    /* A card of a player's gap to each of the others ([seat, hand]), highest score first:
       MahjongRenderer._render_gaps. */
    function renderGaps(score, others) {
        var ranked = others.slice().sort(function (a, b) {
            return b[1].score - a[1].score;
        });
        var rows = ranked.map(function (entry) {
            var other = entry[1];
            var gap = score - other.score;
            var signClass = gap ? " mahjong-score-delta-" + (gap > 0 ? "positive" : "negative") : "";
            var wind = other.seatWind ? '<span lang="ja">' + SEAT_WIND_KANJI[other.seatWind] + "</span>" : "";
            return (
                '<span class="mahjong-score-gap-wind">' + wind + "</span>" +
                '<span class="mahjong-score-gap-name">' + escapeHtml(other.name || GAP_NAMES[entry[0]]) + "</span>" +
                '<span class="mahjong-score-gap' + signClass + '">' + scoreDigits(gap, true) + "</span>"
            );
        });
        if (!rows.length) return "";
        return '<span class="mahjong-score-gaps" aria-hidden="true">' + rows.join("") + "</span>";
    }

    function renderScore(score, startingScore, gaps) {
        var delta = score - startingScore;
        var signClass = delta ? " mahjong-score-delta-" + (delta > 0 ? "positive" : "negative") : "";
        var label = "Score: " + score + ", " + (delta ? (delta > 0 ? "+" : "") + delta : "±0") + " from " + startingScore;
        return (
            '<span class="mahjong-score" role="img" aria-label="' + label + '">' +
            '<span class="mahjong-score-value">' + scoreDigits(score) + "</span>" +
            '<span class="mahjong-score-delta' + signClass + '">' + scoreDigits(delta, true) + "</span>" +
            (gaps || "") + "</span>"
        );
    }

    Board.prototype.seat = function (hand, startingScore, others) {
        var parts = ['<div class="mahjong-seat">'];
        if (hand.seatWind) {
            var label = "Seat Wind: " + capitalize(hand.seatWind);
            parts.push(
                '<span class="mahjong-seat-wind" role="img" aria-label="' + label + '" title="' + label + '">' +
                    '<span lang="ja">' + SEAT_WIND_KANJI[hand.seatWind] + "</span></span>"
            );
        }
        if (hand.score !== null && hand.score !== undefined) {
            parts.push(renderScore(hand.score, startingScore, renderGaps(hand.score, others || [])));
        }
        if (hand.name) parts.push('<span class="mahjong-player-name">' + escapeHtml(hand.name) + "</span>");
        parts.push("</div>");
        return parts;
    };

    Board.prototype.sticks = function (board) {
        var parts = ['<div class="mahjong-sticks">'];
        STICKS.forEach(function (stick) {
            var count = board[stick[0]];
            if (count) {
                var label = stick[2] + ": " + count;
                parts.push(
                    '<span class="mahjong-stick mahjong-stick-' + stick[0] + '" role="img" ' +
                        'aria-label="' + label + '" title="' + label + '">' +
                        use(stick[1], "tenbou", STICK_WIDTH, STICK_HEIGHT) +
                        '<span class="mahjong-stick-count">&times;' + count + "</span></span>"
                );
            }
        });
        parts.push("</div>");
        return parts;
    };

    function roundMarker(roundWind) {
        var label = "Round marker: " + capitalize(roundWind);
        return (
            '<span class="mahjong-round-marker" role="img" aria-label="' + label + '" title="' + label + '">' +
            use(ROUND_MARKERS[roundWind], "marker", MARKER_WIDTH, MARKER_HEIGHT) + "</span>"
        );
    }

    Board.prototype.player = function (hand, sticks, marker, standing, startingScore, others) {
        sticks = sticks && (sticks.riichi || sticks.honba) ? sticks : null;
        var hasScore = hand.score !== null && hand.score !== undefined;
        var parts = [];
        if (hand.discards.length) parts = parts.concat(this.discards(hand.discards));
        if (hand.riichiStick) {
            parts.push(
                '<span class="mahjong-riichi-stick" role="img" aria-label="Riichi" title="Riichi">' +
                    use("1000", "tenbou", STICK_WIDTH, STICK_HEIGHT) + "</span>"
            );
        }
        if (hand.seatWind || hasScore || hand.name || sticks || marker) {
            parts.push('<div class="mahjong-status">');
            if (hand.seatWind || hasScore || hand.name) parts = parts.concat(this.seat(hand, startingScore, others));
            if (sticks) parts = parts.concat(this.sticks(sticks));
            if (marker) parts.push(roundMarker(marker));
            parts.push("</div>");
        }
        if (hand.closed.length || hand.melds.length || hand.draw) parts = parts.concat(this.handRow(hand, standing));
        return parts;
    };

    Board.prototype.doraRow = function (board) {
        var self = this;
        var hasRoundInfo = board.roundWind !== null || board.remaining !== null;
        if (!(board.dora.length || hasRoundInfo)) return [];
        var parts = ['<div class="mahjong-dora-row">'];
        if (board.dora.length) {
            var label = board.dora.length === 1 ? "Dora indicator" : "Dora indicators";
            if (board.ura.length) label += ", with ura dora";
            parts.push(
                '<div class="mahjong-dora" role="group" aria-label="' + label + '">',
                '<span class="mahjong-dora-tiles mahjong-dora-wall">'
            );
            for (var i = board.dora.length; i < MAX_DORA_INDICATORS; i++) parts.push(WALL_BACK_TILE_HTML);
            board.dora.forEach(function (tile, index) {
                if (index < board.ura.length) {
                    parts.push(
                        '<span class="mahjong-dora-stack">' + self.tile(board.ura[index], " (ura dora)") + self.tile(tile) + "</span>"
                    );
                } else {
                    parts.push(self.tile(tile));
                }
            });
            parts.push("</span>", "</div>");
        }
        if (hasRoundInfo) {
            parts.push('<span class="mahjong-round-info">');
            if (board.roundWind !== null && board.roundNumber !== null) {
                var name = capitalize(board.roundWind) + " " + board.roundNumber;
                var kanji = SEAT_WIND_KANJI[board.roundWind] + ROUND_NUMBER_KANJI[board.roundNumber];
                parts.push(
                    '<span class="mahjong-round" role="img" aria-label="Round: ' + name + '" title="Round: ' + name + '">' +
                        '<span lang="ja">' + kanji + "</span></span>"
                );
            }
            if (board.remaining !== null) {
                var remaining = board.remaining + " tiles remaining";
                parts.push(
                    '<span class="mahjong-remaining" role="img" aria-label="' + remaining + '" title="' + remaining + '">' +
                        '<span lang="ja">残 ' + board.remaining + "</span></span>"
                );
            }
            parts.push("</span>");
        }
        parts.push("</div>");
        return parts;
    };

    /* The table's markup: MahjongRenderer.render_board for a board from boardFromStep. */
    Board.prototype.render = function (board) {
        var self = this;
        var players = [["self", board]].concat(
            OPPONENT_SEATS.filter(function (seat) {
                return board.opponents[seat];
            }).map(function (seat) {
                return [seat, board.opponents[seat]];
            })
        );
        var onTable = players.length > 1;
        // Every player with a score, for each score's card of gaps to the others.
        var scored = players.filter(function (entry) {
            return entry[1].score !== null && entry[1].score !== undefined;
        });
        var dealer = "self";
        for (var i = 0; i < players.length; i++) {
            if (players[i][1].seatWind === "east") {
                dealer = players[i][0];
                break;
            }
        }
        var markerWind =
            ROUND_MARKERS[board.roundWind] && board.roundNumber !== null
                ? SEAT_WINDS[(((1 - board.roundNumber) % 4) + 4) % 4]
                : null;
        var parts = [];
        if (onTable) parts.push('<div class="' + this.tableClass + '">');
        parts = parts.concat(this.doraRow(board));
        players.forEach(function (entry) {
            var seat = entry[0];
            var player = entry[1];
            var body = self.player(
                player,
                seat === dealer ? board : null,
                markerWind && player.seatWind === markerWind ? board.roundWind : null,
                seat !== "self",
                board.startingScore,
                scored.filter(function (other) {
                    return other[0] !== seat;
                })
            );
            if (!body.length) return;
            if (onTable) {
                body = [
                    '<div class="mahjong-player mahjong-player-' + seat + '" role="group" aria-label="' + PLAYER_NAMES[seat] + '">',
                ]
                    .concat(body)
                    .concat(["</div>"]);
            }
            parts = parts.concat(body);
        });
        if (onTable) parts.push("</div>");
        return parts.join("");
    };

    /* The table at a step, seen from seat ``pov``: paifu.build_board. */
    /* The table at a step, seen from seat pov (paifu.build_board): unless tsumogiri is false, its
       tsumogiri discards are marked. */
    function boardFromStep(data, roundIndex, stepIndex, pov, openHands, tsumogiri) {
        var round = data.rounds[roundIndex];
        var step = round.s[stepIndex];
        // At a round's end, the players who show their hands there (paifu.shown_seats) show them.
        var shown = (step.x && step.v) || [];
        var hands = step.s.map(function (view, seat) {
            var hidden = !openHands && seat !== pov && shown.indexOf(seat) < 0;
            var closed = view.h.map(hidden ? backTile : parseToken);
            var draw = view.w ? (hidden ? backTile() : parseToken(view.w)) : null;
            return {
                seatWind: SEAT_WINDS[(((seat - round.d) % 4) + 4) % 4],
                score: view.p,
                name: data.names ? data.names[seat] : null,
                closed: closed,
                draw: draw,
                melds: view.m.map(function (meld) {
                    return { type: meld.t, source: meld.f, tiles: meld.s.map(parseToken) };
                }),
                discards: view.d.map(function (token) {
                    var tile = parseToken(token);
                    if (tsumogiri === false) tile.tsumogiri = false;
                    return tile;
                }),
            };
        });
        var board = hands[pov];
        board.opponents = {};
        OPPONENT_SEATS.forEach(function (position, i) {
            board.opponents[position] = hands[(pov + i + 1) % 4];
        });
        board.dora = step.o.map(parseToken);
        board.ura = (step.u || []).map(parseToken);
        // Each riichi stick put down this round sits with its player (paifu.build_board); those left
        // from earlier rounds, with the dealer.
        var declared = step.rd || [];
        declared.forEach(function (seat) {
            hands[seat].riichiStick = true;
        });
        board.riichi = step.k - declared.length;
        board.honba = round.h;
        board.roundWind = round.w;
        board.roundNumber = round.n;
        board.remaining = step.r;
        board.startingScore = data.start;
        return board;
    }

    /* Whether the draw buttons stop at a step: each of seat ``pov``'s draws, and each round's
       deal and result. */
    function isDrawStop(step, pov) {
        return step.t === "deal" || step.t === "result" || (step.t === "draw" && step.a === pov);
    }

    /* Rebuild each round's steps in place: the page gives the first in full, then each with only
       the keys that changed since the one before, and its seats likewise. */
    function expandSteps(data) {
        data.rounds.forEach(function (round) {
            var before = { s: [{}, {}, {}, {}] };
            round.s = round.s.map(function (change) {
                var step = Object.assign({}, before, change);
                step.s = before.s.map(function (seat, index) {
                    return Object.assign({}, seat, change.s[index]);
                });
                before = step;
                return step;
            });
        });
        return data;
    }

    /* The [round, step] of the next (by = 1) or previous (by = -1) step from a step that passes
       ``test(round, step)``, carrying on into the next or previous round; null if there's none. */
    function findStep(data, roundIndex, stepIndex, by, test) {
        var round = roundIndex;
        var step = stepIndex;
        for (;;) {
            step += by;
            if (step < 0 || step >= data.rounds[round].s.length) {
                round += by;
                if (round < 0 || round >= data.rounds.length) return null;
                step = by > 0 ? 0 : data.rounds[round].s.length - 1;
            }
            if (test(data.rounds[round], step)) return [round, step];
        }
    }

    /* The [round, step] of seat ``pov``'s next (by = 1) or previous (by = -1) draw from a step,
       carrying on into the next or previous round; the game's first or last step if there's none. */
    function drawStop(data, roundIndex, stepIndex, by, pov) {
        var rounds = data.rounds;
        var stop = findStep(data, roundIndex, stepIndex, by, function (round, step) {
            return isDrawStop(round.s[step], pov);
        });
        return stop || (by > 0 ? [rounds.length - 1, rounds[rounds.length - 1].s.length - 1] : [0, 0]);
    }

    /* Where a step sits along the timeline, from 0 (the deal) to 1 (the result). */
    function timelineAt(stepIndex, steps) {
        return steps > 1 ? stepIndex / (steps - 1) : 0;
    }

    function timelineMark(kind, stepIndex, title, steps) {
        return (
            '<i class="mahjong-paifu-mark mahjong-paifu-mark-' + kind + '" style="--at:' + timelineAt(stepIndex, steps) +
            '" data-step="' + stepIndex + '" title="' + escapeHtml(title) + '"></i>'
        );
    }

    /* The next (by 1) or previous (by -1) step with a note, across rounds: [round, step], or
       null when there's none that way. */
    function noteStop(data, roundIndex, stepIndex, by) {
        return findStep(data, roundIndex, stepIndex, by, function (round, step) {
            return Boolean(round.c) && Object.prototype.hasOwnProperty.call(round.c, step);
        });
    }

    /* The timeline for a round, seen from seat ``pov``: the players' names, and a lane for each
       (POV first, then the others in turn order) marking their turns, calls, kans and riichi
       (shaded from then on), and how the round ended for them. */
    function timelineMarkup(data, roundIndex, pov) {
        var steps = data.rounds[roundIndex].s;
        var count = steps.length;
        var names = [];
        var lanes = [];
        for (var offset = 0; offset < 4; offset++) {
            var seat = (pov + offset) % 4;
            var povClass = offset === 0 ? " is-pov" : "";
            var band = "";
            var marks = [];
            steps.forEach(function (step, i) {
                var kind = null;
                if (step.t === "result") {
                    if (step.wn && step.wn.indexOf(seat) >= 0) kind = "win";
                    else if (step.di && step.di.indexOf(seat) >= 0) kind = "deal-in";
                    else if (!step.wn || !step.wn.length) kind = "ryuukyoku";
                } else if (step.a === seat) {
                    kind = { draw: "turn", call: "call", kan: "kan", riichi: "riichi" }[step.t] || null;
                }
                if (kind === "riichi") {
                    band = '<span class="mahjong-paifu-band" style="--at:' + timelineAt(i, count) + '"></span>';
                }
                if (kind) marks.push(timelineMark(kind, i, step.e, count));
            });
            var name = escapeHtml(data.names[seat]);
            names.push(
                '<button type="button" class="mahjong-paifu-name' + povClass + '" data-seat="' + seat +
                    '" aria-pressed="' + (offset === 0) + '" title="View from ' + name + "'s seat\">" + name + "</button>"
            );
            lanes.push('<div class="mahjong-paifu-lane' + povClass + '">' + band + marks.join("") + "</div>");
        }
        // The author's notes, if any, get a row of their own on top.
        var notes = data.rounds[roundIndex].c;
        if (notes) {
            var noteMarks = Object.keys(notes)
                .map(Number)
                .sort(function (a, b) {
                    return a - b;
                })
                .map(function (i) {
                    return timelineMark("note", i, notes[i], count);
                });
            names.unshift('<span class="mahjong-paifu-name mahjong-paifu-notes-label" aria-hidden="true">Notes</span>');
            lanes.unshift('<div class="mahjong-paifu-lane mahjong-paifu-lane-notes">' + noteMarks.join("") + "</div>");
        }
        lanes.push('<span class="mahjong-paifu-playhead" style="--at:0"></span>');
        return { names: names.join(""), lanes: lanes.join("") };
    }

    function renderStep(data, roundIndex, stepIndex, pov, openHands, scheme, tsumogiri) {
        return new Board(data, scheme).render(boardFromStep(data, roundIndex, stepIndex, pov, openHands, tsumogiri));
    }

    /* The viewer: wires a figure's controls to its steps. */
    /* Autoplay: a step a second at 1x speed, with a longer look at each round's result. */
    var PLAY_STEP_MS = 1000;
    var PLAY_HOLD = { result: 3 };
    var SPEEDS = [0.5, 1, 2, 4];

    var ROUND_LETTERS = { east: "E", south: "S", west: "W", north: "N" };

    /* A round as a link names it, like a note does in English: S2, or S2-1 with 1 honba. */
    function roundName(round) {
        return ROUND_LETTERS[round.w] + round.n + (round.h ? "-" + round.h : "");
    }

    /* The viewer and moment a link's hash points at: "#paifu-2/S2-1/34" is step 34 of South 2
       (1 honba) in the page's second viewer; the round and step may be left out. null if the hash
       isn't one. */
    function parseMoment(hash) {
        var match = /^#(paifu-\d+)(?:\/([ESWN]\d(?:-\d+)?)(?:\/(\d+))?)?$/i.exec(hash || "");
        return match && { id: match[1], round: match[2] || null, step: match[3] ? Number(match[3]) : null };
    }

    /* The point nearest (x, y) within radius, of points {x, y}: its index, or -1. A later point
       (drawn on top) wins a tie. */
    function nearestPoint(points, x, y, radius) {
        var best = -1;
        var bestDistance = radius * radius;
        points.forEach(function (point, index) {
            var distance = (point.x - x) * (point.x - x) + (point.y - y) * (point.y - y);
            if (distance <= bestDistance) {
                best = index;
                bestDistance = distance;
            }
        });
        return best;
    }

    function Viewer(figure) {
        this.figure = figure;
        this.data = expandSteps(JSON.parse(figure.querySelector("script.mahjong-paifu-data").textContent));
        this.board = new Board(this.data);
        if (this.data.theme === "auto") {
            // Asks the stylesheet which scheme it shows, so any way a site switches to dark (an
            // attribute, a class, its own CSS) is followed. Empty, and display: contents or none.
            this.schemeProbe = document.createElement("span");
            this.schemeProbe.className = "mahjong-tile-light";
            figure.appendChild(this.schemeProbe);
            this.board.scheme = this.currentScheme();
            watchScheme();
        }
        this.round = this.data.round || 0; // the round option's, or East 1
        this.step = 0;
        this.pov = this.data.pov;
        this.open = this.data.open;
        this.tsumogiri = this.data.tg !== false;
        this.controls = figure.querySelector(".mahjong-paifu-controls");
        this.roundSelect = figure.querySelector(".mahjong-paifu-round");
        this.slider = figure.querySelector(".mahjong-paifu-slider");
        this.counter = figure.querySelector(".mahjong-paifu-counter");
        this.handsButton = figure.querySelector('[data-paifu="hands"]');
        this.tsumogiriButton = figure.querySelector('[data-paifu="tsumogiri"]');
        this.result = figure.querySelector(".mahjong-paifu-result");
        this.note = figure.querySelector(".mahjong-paifu-note"); // only when the block has notes
        this.names = figure.querySelector(".mahjong-paifu-names");
        this.lanes = figure.querySelector(".mahjong-paifu-lanes");
        this.timelineFor = null; // the round and POV the lanes show
        this.playButton = figure.querySelector('[data-paifu="play"]');
        this.speedButton = figure.querySelector('[data-paifu="speed"]');
        this.backButtons = figure.querySelectorAll('[data-paifu="prev"], [data-paifu="prev-draw"]');
        this.forwardButtons = figure.querySelectorAll('[data-paifu="next"], [data-paifu="next-draw"]');
        this.linkButton = figure.querySelector('[data-paifu="link"]');
        this.copiedTimer = null;
        this.speed = 1;
        this.playing = false;
        this.timer = null;
        this.bind();
        this.controls.hidden = false;
        this.render();
    }

    /* Show the score of the graph's point nearest the event, if it's near one; hide it otherwise. */
    Viewer.prototype.showGraphTip = function (graph, event) {
        var tip = this.result.querySelector(".mahjong-paifu-tip");
        var active = this.result.querySelector(".mahjong-paifu-marker.is-active");
        var matrix = graph && graph.getScreenCTM();
        var markers = graph ? graph.querySelectorAll(".mahjong-paifu-marker") : [];
        var index = -1;
        var points = [];
        if (matrix) {
            var spot = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
            points = Array.prototype.map.call(markers, function (marker) {
                return { x: Number(marker.getAttribute("data-x")), y: Number(marker.getAttribute("data-y")) };
            });
            index = nearestPoint(points, spot.x, spot.y, 16);
        }
        var marker = index < 0 ? null : markers[index];
        if (active && active !== marker) active.classList.remove("is-active");
        if (!tip) return;
        if (!marker) {
            tip.hidden = true;
            return;
        }
        marker.classList.add("is-active");
        var scale = graph.getBoundingClientRect().width / graph.viewBox.baseVal.width;
        tip.textContent = marker.getAttribute("data-score");
        tip.style.left = points[index].x * scale + "px";
        tip.style.top = points[index].y * scale + "px";
        tip.hidden = false;
    };

    Viewer.prototype.steps = function () {
        return this.data.rounds[this.round].s.length;
    };

    Viewer.prototype.go = function (round, step) {
        this.round = Math.max(0, Math.min(this.data.rounds.length - 1, round));
        this.step = Math.max(0, Math.min(this.steps() - 1, step));
        this.render();
    };

    Viewer.prototype.move = function (by) {
        var step = this.step + by;
        if (step < 0 && this.round > 0) {
            this.round--;
            step = this.steps() - 1;
        } else if (step >= this.steps() && this.round < this.data.rounds.length - 1) {
            this.round++;
            step = 0;
        }
        this.go(this.round, step);
    };

    Viewer.prototype.atEnd = function () {
        return this.round === this.data.rounds.length - 1 && this.step === this.steps() - 1;
    };

    Viewer.prototype.play = function () {
        this.playing = true;
        this.renderPlay();
        // From the end of the game, play the round again.
        if (this.atEnd()) this.go(this.round, 0);
        else this.schedule();
    };

    Viewer.prototype.pause = function () {
        this.playing = false;
        clearTimeout(this.timer);
        this.timer = null;
        this.renderPlay();
    };

    /* Wait out the current step, then take the next. Called on every render, so moving
       elsewhere while playing restarts the wait from the new step. */
    Viewer.prototype.schedule = function () {
        clearTimeout(this.timer);
        if (!this.playing) return;
        if (this.atEnd()) return this.pause();
        var self = this;
        var kind = this.data.rounds[this.round].s[this.step].t;
        var delay = (PLAY_STEP_MS * (PLAY_HOLD[kind] || 1)) / this.speed;
        this.timer = setTimeout(function () {
            // Instant navigation may have replaced the page.
            if (!self.figure.isConnected) return self.pause();
            self.move(1);
        }, delay);
    };

    Viewer.prototype.renderPlay = function () {
        var label = this.playing ? "Pause" : "Play";
        this.playButton.setAttribute("aria-label", label);
        this.playButton.title = label;
        // The button holds both icons; the CSS shows pause while playing.
        this.playButton.classList.toggle("is-playing", this.playing);
    };

    /* Step through SPEEDS: ``wrap`` cycles past the ends (the button), otherwise they stop (keys). */
    Viewer.prototype.changeSpeed = function (by, wrap) {
        var i = SPEEDS.indexOf(this.speed) + by;
        if (wrap) i = (i + SPEEDS.length) % SPEEDS.length;
        this.speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i))];
        var label = this.speed + "\u00d7";
        this.speedButton.textContent = label;
        this.speedButton.setAttribute("aria-label", "Speed " + label);
        this.schedule();
    };

    Viewer.prototype.setPov = function (seat) {
        if (seat === this.pov || !(seat >= 0 && seat < 4)) return;
        this.pov = seat;
        this.render();
    };

    Viewer.prototype.toggleHands = function () {
        this.open = !this.open;
        this.handsButton.setAttribute("aria-pressed", String(this.open));
        this.render();
    };

    Viewer.prototype.toggleTsumogiri = function () {
        this.tsumogiri = !this.tsumogiri;
        this.tsumogiriButton.setAttribute("aria-pressed", String(this.tsumogiri));
        this.render();
    };

    /* Go to a link's moment: its round (or the one shown), at its step (from 1, or the first). */
    Viewer.prototype.show = function (moment) {
        var round = this.round;
        if (moment.round) {
            var name = moment.round.toUpperCase();
            this.data.rounds.forEach(function (candidate, index) {
                if (roundName(candidate) === name) round = index;
            });
        }
        this.pause();
        this.go(round, moment.step ? moment.step - 1 : 0);
    };

    /* Put a link to the step shown in the address bar, and on the clipboard where the browser
       allows it, showing a check for a moment. */
    Viewer.prototype.copyLink = function () {
        var self = this;
        var hash = "#" + this.figure.id + "/" + roundName(this.data.rounds[this.round]) + "/" + (this.step + 1);
        var url = location.href.split("#")[0] + hash;
        // Replacing the address doesn't fire hashchange, so the page stays where it is.
        history.replaceState(history.state, "", url);
        function done(copied) {
            var label = copied ? "Link copied" : "Link in the address bar";
            self.linkButton.classList.add("is-copied");
            self.linkButton.title = label;
            self.linkButton.setAttribute("aria-label", label);
            clearTimeout(self.copiedTimer);
            self.copiedTimer = setTimeout(function () {
                self.linkButton.classList.remove("is-copied");
                self.linkButton.title = "Copy a link to this step";
                self.linkButton.setAttribute("aria-label", "Copy a link to this step");
            }, 1500);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(
                function () {
                    done(true);
                },
                function () {
                    done(false);
                }
            );
        } else {
            done(false);
        }
    };

    Viewer.prototype.toggleLegend = function () {
        var legend = this.figure.querySelector(".mahjong-paifu-legend");
        legend.hidden = !legend.hidden;
        var button = this.figure.querySelector('[data-paifu="legend"]');
        button.setAttribute("aria-expanded", String(!legend.hidden));
        button.title = legend.hidden ? "Show the timeline's legend" : "Hide the timeline's legend";
    };

    Viewer.prototype.moveDraw = function (by) {
        var stop = drawStop(this.data, this.round, this.step, by, this.pov);
        this.go(stop[0], stop[1]);
    };

    Viewer.prototype.bind = function () {
        var self = this;
        var actions = {
            first: function () {
                self.go(self.round, 0);
            },
            prev: function () {
                self.move(-1);
            },
            next: function () {
                self.move(1);
            },
            last: function () {
                self.go(self.round, self.steps() - 1);
            },
            "prev-draw": function () {
                self.moveDraw(-1);
            },
            "next-draw": function () {
                self.moveDraw(1);
            },
            play: function () {
                if (self.playing) self.pause();
                else self.play();
            },
            speed: function () {
                self.changeSpeed(1, true);
            },
            hands: function () {
                self.toggleHands();
            },
            tsumogiri: function () {
                self.toggleTsumogiri();
            },
            legend: function () {
                self.toggleLegend();
            },
            link: function () {
                self.copyLink();
            },
        };
        this.figure.querySelectorAll("[data-paifu]").forEach(function (button) {
            button.addEventListener("click", actions[button.getAttribute("data-paifu")]);
        });
        this.roundSelect.addEventListener("change", function () {
            self.go(Number(self.roundSelect.value), 0);
        });
        // Dragging fires input faster than the board redraws: draw once a frame.
        var sliderFrame = null;
        this.slider.addEventListener("input", function () {
            if (sliderFrame !== null) return;
            sliderFrame = requestAnimationFrame(function () {
                sliderFrame = null;
                self.go(self.round, Number(self.slider.value));
            });
        });
        // A player's name on the timeline, or their seat on the board, makes them the POV.
        this.names.addEventListener("click", function (event) {
            var name = event.target.closest("[data-seat]");
            if (name) self.setPov(Number(name.getAttribute("data-seat")));
        });
        this.figure.addEventListener("click", function (event) {
            var seat = event.target.closest(".mahjong-table .mahjong-seat");
            var player = seat && seat.closest(".mahjong-player");
            if (!player) return;
            for (var offset = 0; offset < POSITIONS.length; offset++) {
                if (player.classList.contains("mahjong-player-" + POSITIONS[offset])) {
                    return self.setPov((self.pov + offset) % 4);
                }
            }
        });
        // On a touch screen, swiping across the board steps through the round: left for the next
        // step, right for the previous, as turning pages. A swipe is mostly sideways, at least
        // SWIPE_DISTANCE long, and quick; the board leaves vertical swipes to the page's scrolling.
        var swipe = null;
        var swiped = false;
        this.figure.addEventListener("pointerdown", function (event) {
            if (event.pointerType === "mouse" || !event.isPrimary) return;
            if (!(event.target.closest && event.target.closest(".mahjong-table"))) return;
            swipe = { x: event.clientX, y: event.clientY, time: event.timeStamp };
        });
        this.figure.addEventListener("pointercancel", function () {
            swipe = null;
        });
        this.figure.addEventListener("pointerup", function (event) {
            if (!swipe || !event.isPrimary) return;
            var dx = event.clientX - swipe.x;
            var dy = event.clientY - swipe.y;
            var quick = event.timeStamp - swipe.time < SWIPE_TIME;
            swipe = null;
            if (!quick || Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.5) return;
            swiped = true;
            if (dx < 0) actions.next();
            else actions.prev();
        });
        // A swipe that ends on a seat isn't a tap on it (which would change the POV).
        this.figure.addEventListener(
            "click",
            function (event) {
                if (!swiped) return;
                swiped = false;
                event.stopPropagation();
                event.preventDefault();
            },
            true
        );
        // Clicking a marker goes to its step; clicking elsewhere on the lanes, to the nearest step.
        this.lanes.addEventListener("click", function (event) {
            var mark = event.target.closest("[data-step]");
            if (mark) return self.go(self.round, Number(mark.getAttribute("data-step")));
            var box = self.lanes.getBoundingClientRect();
            var inset = parseFloat(getComputedStyle(self.lanes).getPropertyValue("--mahjong-paifu-inset")) || 0;
            var at = (event.clientX - box.left - inset) / Math.max(1, box.width - 2 * inset);
            self.go(self.round, Math.round(Math.max(0, Math.min(1, at)) * (self.steps() - 1)));
        });
        var keys = {
            " ": actions.play,
            ArrowLeft: actions.prev,
            ArrowRight: actions.next,
            ArrowUp: actions["prev-draw"],
            ArrowDown: actions["next-draw"],
            // , and .: the previous and next notes.
            ",": function () {
                self.moveNote(-1);
            },
            ".": function () {
                self.moveNote(1);
            },
            Home: actions.first,
            End: actions.last,
            PageUp: function () {
                self.go(self.round - 1, 0);
            },
            PageDown: function () {
                self.go(self.round + 1, 0);
            },
            h: actions.hands,
            H: actions.hands,
            t: actions.tsumogiri,
            T: actions.tsumogiri,
            "+": function () {
                self.changeSpeed(1, false);
            },
            "=": function () {
                self.changeSpeed(1, false);
            },
            "-": function () {
                self.changeSpeed(-1, false);
            },
            _: function () {
                self.changeSpeed(-1, false);
            },
        };
        // 1-4: the seats, in the log's order.
        [1, 2, 3, 4].forEach(function (number) {
            keys[number] = function () {
                self.setPov(number - 1);
            };
        });
        // The score graph's tooltip: the score of the point nearest the pointer, or a tap.
        var graphTip = function (event) {
            self.showGraphTip(event.target.closest && event.target.closest(".mahjong-paifu-graph"), event);
        };
        this.result.addEventListener("pointermove", graphTip);
        this.result.addEventListener("pointerdown", graphTip);
        this.result.addEventListener("pointerleave", function (event) {
            if (event.pointerType === "mouse") self.showGraphTip(null);
        });
        this.figure.addEventListener("keydown", function (event) {
            var target = event.target;
            if (target.closest && target.closest("select, input")) return;
            // A focused button already takes Space as a click.
            if (event.key === " " && target.closest && target.closest("button")) return;
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (keys[event.key]) {
                event.preventDefault();
                // Keep the page's own shortcuts (Material's , and . for the previous and next pages) out of it.
                event.stopPropagation();
                keys[event.key]();
            }
        });
    };

    /* The color scheme the page's CSS shows: dark when it hides light tile artwork. */
    Viewer.prototype.currentScheme = function () {
        return getComputedStyle(this.schemeProbe).display === "none" ? "dark" : "light";
    };

    /* Redraw the table in the scheme the page now shows, if it changed. */
    Viewer.prototype.updateScheme = function () {
        var scheme = this.currentScheme();
        if (scheme === this.board.scheme) return;
        this.board.scheme = scheme;
        this.renderTable(this.data.rounds[this.round].s[this.step]);
    };

    Viewer.prototype.render = function () {
        var step = this.data.rounds[this.round].s[this.step];
        this.renderTable(step);
        this.roundSelect.value = String(this.round);
        this.slider.max = String(this.steps() - 1);
        this.slider.value = String(this.step);
        // Screen readers announce the step and what happened in it, not the slider's 0-based value.
        // With tsumogiri hidden, so is a discard's "(tsumogiri)" (replay.py words it so).
        var event = this.tsumogiri ? step.e : step.e.replace(/ \(tsumogiri\)$/, "");
        this.slider.setAttribute("aria-valuetext", "Step " + (this.step + 1) + " of " + this.steps() + ": " + event);
        this.renderTimeline();
        this.counter.textContent = this.step + 1 + " / " + this.steps();
        if (step.x) {
            this.result.innerHTML = step.x;
            this.result.hidden = false;
        } else {
            this.result.innerHTML = "";
            this.result.hidden = true;
        }
        this.renderNote();
        var atStart = this.round === 0 && this.step === 0;
        var atEnd = this.atEnd();
        this.backButtons.forEach(function (button) {
            button.disabled = atStart;
        });
        this.forwardButtons.forEach(function (button) {
            button.disabled = atEnd;
        });
        this.schedule();
    };

    /* Draw the step's table, marking the latest discard. */
    Viewer.prototype.renderTable = function (step) {
        var template = document.createElement("template");
        template.innerHTML = this.board.render(boardFromStep(this.data, this.round, this.step, this.pov, this.open, this.tsumogiri));
        // Swap the table's contents, not the table: WebKit lays a new one (a size container) out empty
        // first, which shortens the page for a moment and scrolls it up when the viewer is near the end.
        var table = this.figure.querySelector(".mahjong-table");
        var fresh = template.content.firstElementChild;
        table.className = fresh.className;
        table.replaceChildren.apply(table, Array.prototype.slice.call(fresh.childNodes));
        this.highlightLast(step);
        // Arriving at a riichi win's end turns the ura dora up, one slot after another from the
        // right; redrawing the same step (a new POV, hands shown) leaves them in place.
        var shown = this.round + ":" + this.step;
        if (shown !== this.shownStep) {
            var stacks = table.querySelectorAll(".mahjong-dora-stack");
            for (var i = 0; i < stacks.length; i++) {
                stacks[i].style.setProperty("--mahjong-reveal-order", String(stacks.length - 1 - i));
                stacks[i].classList.add("is-revealing");
            }
        }
        this.shownStep = shown;
    };

    /* Draw the lanes when the round or POV changes, and move the playhead and slider fill. */
    Viewer.prototype.renderTimeline = function () {
        var key = this.round + ":" + this.pov;
        if (this.timelineFor !== key) {
            var markup = timelineMarkup(this.data, this.round, this.pov);
            var focused = this.names.contains(document.activeElement) && document.activeElement.getAttribute("data-seat");
            this.names.innerHTML = markup.names;
            this.lanes.innerHTML = markup.lanes;
            this.timelineFor = key;
            // Rebuilding the names drops focus: put it back on the same player's.
            if (focused) this.names.querySelector('[data-seat="' + focused + '"]').focus();
        }
        var at = timelineAt(this.step, this.steps());
        this.lanes.querySelector(".mahjong-paifu-playhead").style.setProperty("--at", String(at));
        this.slider.style.setProperty("--p", at * 100 + "%");
    };

    Viewer.prototype.renderNote = function () {
        if (!this.note) return;
        // Each note's HTML is in the page, under the round and step it's for.
        var note = this.figure.querySelector(
            '.mahjong-paifu-notes [data-round="' + this.round + '"][data-step="' + this.step + '"]'
        );
        this.note.innerHTML = note ? note.innerHTML : "";
        this.note.hidden = !note;
    };

    Viewer.prototype.moveNote = function (by) {
        var stop = noteStop(this.data, this.round, this.step, by);
        if (stop) this.go(stop[0], stop[1]);
    };

    /* Mark the latest discard, which the next step may call or win on. */
    Viewer.prototype.highlightLast = function (step) {
        if (!step.l) return;
        var position = POSITIONS[(step.l[0] - this.pov + 4) % 4];
        var tiles = this.figure.querySelectorAll(".mahjong-player-" + position + " .mahjong-discards .mahjong-tile");
        if (tiles[step.l[1]]) tiles[step.l[1]].classList.add("mahjong-tile-last");
    };

    /* Redraw the auto-theme viewers when the page changes color scheme. Sites switch it with an
       attribute or class on <html> or <body> (Material: data-md-color-scheme on <body>), or with a
       media query on the system's setting, so watch both; each viewer asks its CSS what it now
       shows. Observers run before the next paint, so the tiles never show blank. Called as each
       viewer starts, so it also follows a <body> that instant navigation replaced. */
    var schemeObserver = null;

    function updateSchemes() {
        document.querySelectorAll("figure.mahjong-paifu").forEach(function (figure) {
            var viewer = figure.mahjongViewer;
            if (viewer && viewer.schemeProbe) viewer.updateScheme();
        });
    }

    function watchScheme() {
        if (typeof MutationObserver !== "function") return;
        if (!schemeObserver) {
            schemeObserver = new MutationObserver(updateSchemes);
            var media = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
            if (media && media.addEventListener) media.addEventListener("change", updateSchemes);
        }
        schemeObserver.observe(document.documentElement, { attributes: true });
        schemeObserver.observe(document.body, { attributes: true });
    }

    function start(figure) {
        figure.setAttribute("data-ready", "");
        try {
            figure.mahjongViewer = new Viewer(figure);
        } catch (error) {
            console.error("pymdownx-mahjong: couldn't start the paifu viewer", error);
        }
    }

    // A viewer starts as it nears the screen, so a page of games only sets up the ones read.
    var observer =
        typeof IntersectionObserver === "function"
            ? new IntersectionObserver(
                  function (entries) {
                      entries.forEach(function (entry) {
                          if (!entry.isIntersecting) return;
                          observer.unobserve(entry.target);
                          start(entry.target);
                      });
                  },
                  { rootMargin: "100% 0px" }
              )
            : null;

    function init() {
        // Instant navigation replaces the page: drop the last page's viewers that never started.
        if (observer) observer.disconnect();
        document.querySelectorAll("figure.mahjong-paifu").forEach(function (figure, index) {
            // Links name a viewer by its place on the page.
            if (!figure.id) figure.id = "paifu-" + (index + 1);
            if (figure.hasAttribute("data-ready")) return;
            if (observer) observer.observe(figure);
            else start(figure);
        });
        openMoment();
    }

    /* Show the moment the page's hash links to, starting its viewer if it hasn't yet. */
    function openMoment() {
        var moment = parseMoment(location.hash);
        var figure = moment && document.getElementById(moment.id);
        if (!figure || !figure.classList.contains("mahjong-paifu")) return;
        if (!figure.hasAttribute("data-ready")) {
            if (observer) observer.unobserve(figure);
            start(figure);
        }
        if (!figure.mahjongViewer) return;
        figure.mahjongViewer.show(moment);
        figure.scrollIntoView({ block: "center" });
    }

    if (typeof module === "object" && module.exports) {
        module.exports = {
            expandSteps: expandSteps,
            nearestPoint: nearestPoint,
            parseMoment: parseMoment,
            roundName: roundName,
            drawStop: drawStop,
            noteStop: noteStop,
            timelineMarkup: timelineMarkup,
            renderStep: renderStep,
        };
    }

    if (typeof document !== "undefined") {
        // Zensical and Material for MkDocs swap pages in place with instant navigation. Their
        // document$ also replays the page first loaded, so it alone starts every page's viewers.
        if (typeof window.document$ !== "undefined" && window.document$.subscribe) window.document$.subscribe(init);
        else if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
        else init();
        window.addEventListener("hashchange", openMoment);
    }
})();
