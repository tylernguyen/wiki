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
    // A three-player (sanma) table: nobody sits across.
    var SANMA_POSITIONS = ["self", "shimo", "kami"];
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

    function use(asset, folder, width, height) {
        return (
            '<svg width="' + (width || TILE_WIDTH) + '" height="' + (height || TILE_HEIGHT) +
            '" aria-hidden="true" focusable="false"><use xlink:href="#mj-' + folder + "-" + asset + '"/></svg>'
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

    /* Draws boards, with the same markup as MahjongRenderer. */
    function Board(options) {
        this.theme = options.theme;
        // The tile art (one drawing for both themes, its colours set by the stylesheet), and any
        // tiles drawn from another folder (the 1p's alternative designs), by notation.
        this.art = options.art || "default";
        this.overrides = options.ov || {};
        this.kanStyle = options.kan;
        this.tableClass = options.table;
        this.tileNames = options.tiles; // each tile's accessible name, by its notation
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
        var svg = use(tile.notation, this.overrides[tile.notation] || this.art);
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
        if (hand.kita) {
            // Sanma's nukidora: each North set aside stands right of the melds.
            var kita = this.tile(parseToken("4z"), " (kita)");
            parts.push(
                '<div class="mahjong-hand-kita" role="group" aria-label="Kita: ' + hand.kita + '">',
                '<div class="mahjong-tiles">'
            );
            for (var k = 0; k < hand.kita; k++) parts.push(kita);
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
        if (hand.closed.length || hand.melds.length || hand.draw || hand.kita) {
            parts = parts.concat(this.handRow(hand, standing));
        }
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
                ? SEAT_WINDS[(((1 - board.roundNumber) % board.players) + board.players) % board.players]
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

    /* The table at a step, seen from seat pov (paifu.build_board): unless tsumogiri is false, its
       tsumogiri discards are marked. */
    function boardFromStep(data, roundIndex, stepIndex, pov, openHands, tsumogiri) {
        var players = playerCount(data);
        var round = data.rounds[roundIndex];
        var step = round.s[stepIndex];
        // At a round's end, the players who show their hands there (paifu.shown_seats) show them.
        var shown = (step.x && step.v) || [];
        var hands = step.s.map(function (view, seat) {
            var hidden = !openHands && seat !== pov && shown.indexOf(seat) < 0;
            var closed = view.h.map(hidden ? backTile : parseToken);
            var draw = view.w ? (hidden ? backTile() : parseToken(view.w)) : null;
            return {
                seatWind: SEAT_WINDS[(((seat - round.d) % players) + players) % players],
                score: view.p,
                name: data.names ? data.names[seat] : null,
                closed: closed,
                draw: draw,
                kita: view.n || 0,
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
        board.players = players;
        board.opponents = {};
        positionsOf(data).slice(1).forEach(function (position, i) {
            board.opponents[position] = hands[(pov + i + 1) % players];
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

    /* The players at the table: 4, or 3 for sanma. */
    function playerCount(data) {
        return data.pl || 4;
    }

    /* The board's positions in turn order from the bottom player. */
    function positionsOf(data) {
        return playerCount(data) === 3 ? SANMA_POSITIONS : POSITIONS;
    }

    /* Whether the draw buttons stop at a step: each of seat ``pov``'s draws, and each round's
       deal and result. */
    function isDrawStop(step, pov) {
        return step.t === "deal" || step.t === "result" || (step.t === "draw" && step.a === pov);
    }

    /* A draw's or plain discard's words, which the page leaves out where they're the usual ones
       (paifu.py's default_event words them the same). */
    function defaultEvent(data, step) {
        if (step.t === "draw") return data.names[step.a] + " draws " + data.tiles[step.s[step.a].w];
        var token = step.s[step.l[0]].d[step.l[1]];
        return (
            data.names[step.l[0]] + " discards " + data.tiles[token.slice(-2)] +
            (token.slice(0, -2).indexOf("t") >= 0 ? " (tsumogiri)" : "")
        );
    }

    /* Rebuild each round's steps in place: the page gives the first in full, then each with only
       the keys that changed since the one before, and its seats likewise. */
    function expandSteps(data) {
        var players = playerCount(data);
        data.rounds.forEach(function (round) {
            var before = { s: [] };
            for (var seat = 0; seat < players; seat++) before.s.push({});
            round.s = round.s.map(function (change) {
                var step = Object.assign({}, before, change);
                step.s = before.s.map(function (seat, index) {
                    return Object.assign({}, seat, change.s[index]);
                });
                if (!("e" in change) && (step.t === "draw" || step.t === "discard")) step.e = defaultEvent(data, step);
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
        var players = playerCount(data);
        for (var offset = 0; offset < players; offset++) {
            var seat = (pov + offset) % players;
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
                    kind = { draw: "turn", call: "call", kan: "kan", kita: "kan", riichi: "riichi" }[step.t] || null;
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

    function renderStep(data, roundIndex, stepIndex, pov, openHands, tsumogiri) {
        return new Board(data).render(boardFromStep(data, roundIndex, stepIndex, pov, openHands, tsumogiri));
    }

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

    /* Tiles in MPSZ notation, each run of a suit under one letter: ["1m", "2m", "5p"] is "12m5p". */
    function tileRun(notations) {
        var text = "";
        var ranks = "";
        var suit = null;
        notations.forEach(function (notation) {
            if (notation[1] !== suit && ranks) {
                text += ranks + suit;
                ranks = "";
            }
            suit = notation[1];
            ranks += notation[0];
        });
        return ranks ? text + ranks + suit : text;
    }

    /* A meld as a figure writes it: (406m<), [5555m], or (555+5m<) for an added kan. */
    function meldNotation(meld) {
        var tiles = meld.s.map(parseToken);
        var suit = tiles[0].notation[1];
        var ranks = tiles.map(function (tile) {
            return tile.notation[0];
        });
        if (meld.t === "kan_closed") return "[" + ranks.join("") + suit + "]";
        var base = ranks.join("");
        if (meld.t === "kan_added") {
            var added = tiles.map(function (tile) {
                return tile.added;
            }).indexOf(true);
            if (added < 0) added = ranks.length - 1;
            base = ranks.slice(0, added).concat(ranks.slice(added + 1)).join("") + "+" + ranks[added];
        }
        return "(" + base + suit + meld.f + ")";
    }

    /* Seat ``seat``'s hand at a step, written as a figure's source: the hand and its melds, then
       its draw and (sanma) kita on lines of their own, so it pastes into a mahjong block. */
    function handNotation(data, roundIndex, stepIndex, seat) {
        var view = data.rounds[roundIndex].s[stepIndex].s[seat];
        var notation = function (token) {
            return parseToken(token).notation;
        };
        var hand = [tileRun(view.h.map(notation))].concat(view.m.map(meldNotation)).filter(Boolean);
        var lines = [hand.join(" ")];
        if (view.w) lines.push("draw: " + notation(view.w));
        if (view.n) lines.push("kita: " + view.n);
        return lines.join("\n");
    }

    /* Put text on the clipboard: a promise of whether it's there. Without the Clipboard API (an
       http page), the older copy command from a selected textarea. */
    function copyText(text) {
        function fallback() {
            var area = document.createElement("textarea");
            area.value = text;
            area.setAttribute("readonly", "");
            area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
            document.body.appendChild(area);
            area.select();
            try {
                return document.execCommand("copy");
            } catch (error) {
                return false;
            } finally {
                area.remove();
            }
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(text).then(
                function () {
                    return true;
                },
                function () {
                    return fallback();
                }
            );
        }
        return Promise.resolve(fallback());
    }

    /* Save a file from a blob. The link stays out of the page, where instant navigation would
       take its click for a page to load. */
    function download(blob, name) {
        var url = URL.createObjectURL(blob);
        var link = document.createElement("a");
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(function () {
            URL.revokeObjectURL(url);
        }, 10000);
    }

    /* A picture of the board, drawn as plain SVG: tiles, edges, shadows, badges, sticks and text as
       SVG shapes, every colour written out, so it opens in any SVG editor as well as a browser.

       Where everything goes comes from the board itself, laid out off screen in a shadow root with
       only the board's own stylesheet: as on a desktop's screen (the stylesheet's screen-width rules
       left out), at PICTURE_LAYOUT wide, with a rem of PICTURE_REM. So it's the same picture from any
       screen. The drawing follows the stylesheet's look (mahjong.css's table section): every tile's
       3D edge faces the bottom of the screen, whatever its seat. The PNG is that SVG drawn
       PICTURE_WIDTH pixels wide. */
    var PICTURE_MARGIN = 12; // CSS px around the table, for the tiles' shadows
    var PICTURE_WIDTH = 3072; // the PNG's width, in pixels
    var PICTURE_LAYOUT = 680; // the figure's width (CSS px): full-size table tiles at PICTURE_REM
    var PICTURE_REM = 20; // CSS px
    // Media rules the picture leaves out: those for the screen's size, and print.
    var LEFT_OUT_MEDIA = /width|height|aspect-ratio|orientation|\bprint\b/i;
    var PLAYER_ANGLES = { self: 0, shimo: -90, toimen: 180, kami: 90 };
    var fontData = {}; // promises of web fonts as data: URLs, by URL
    var fetchedRules = {}; // promises of other sites' stylesheets' rules, by URL
    var symbolSerializer = null;

    function pixels(value) {
        return parseFloat(value) || 0;
    }

    function round(number) {
        return Math.round(number * 100) / 100;
    }

    var colorContext = null;
    var colorCache = {};

    /* A CSS colour as {hex, alpha} in sRGB, or null for none or transparent: resolved by an element
       (for color-mix() and relative colours) and read back from a canvas, so the picture's colours
       are plain hex whatever the stylesheet wrote. */
    function cssColor(value) {
        value = String(value || "").trim();
        if (!value) return null;
        if (Object.prototype.hasOwnProperty.call(colorCache, value)) return colorCache[value];
        if (!colorContext) {
            var canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            colorContext = canvas.getContext("2d", { willReadFrequently: true });
        }
        // Computed colours (rgb(), hex) go straight to the canvas; the rest (color-mix(), relative
        // colours) are resolved by an element first.
        var resolved = value;
        if (!/^(#|rgba?\()/i.test(value)) {
            var probe = document.createElement("i");
            probe.style.color = value;
            if (probe.style.color) {
                document.body.appendChild(probe);
                resolved = getComputedStyle(probe).color;
                probe.remove();
            }
        }
        colorContext.clearRect(0, 0, 1, 1);
        colorContext.fillStyle = "rgba(0, 0, 0, 0)";
        colorContext.fillStyle = resolved;
        colorContext.fillRect(0, 0, 1, 1);
        var data = colorContext.getImageData(0, 0, 1, 1).data;
        var color = data[3]
            ? {
                  hex: "#" + [data[0], data[1], data[2]].map(function (c) {
                      return ("0" + c.toString(16)).slice(-2);
                  }).join(""),
                  alpha: round(data[3] / 255),
              }
            : null;
        colorCache[value] = color;
        return color;
    }

    /* A fill or stroke attribute for a colour, with its opacity where it has one. */
    function paint(attribute, color) {
        if (!color) return " " + attribute + '="none"';
        return " " + attribute + '="' + color.hex + '"' +
            (color.alpha < 1 ? " " + attribute + '-opacity="' + color.alpha + '"' : "");
    }

    /* A rectangle's path, its corners rounded by radii [top left, top right, bottom right, bottom left]. */
    function roundedRect(x, y, width, height, radii) {
        var r = radii.map(function (radius) {
            return Math.max(0, Math.min(radius, width / 2, height / 2));
        });
        return (
            "M" + round(x + r[0]) + " " + round(y) +
            "H" + round(x + width - r[1]) + (r[1] ? "A" + round(r[1]) + " " + round(r[1]) + " 0 0 1 " + round(x + width) + " " + round(y + r[1]) : "") +
            "V" + round(y + height - r[2]) + (r[2] ? "A" + round(r[2]) + " " + round(r[2]) + " 0 0 1 " + round(x + width - r[2]) + " " + round(y + height) : "") +
            "H" + round(x + r[3]) + (r[3] ? "A" + round(r[3]) + " " + round(r[3]) + " 0 0 1 " + round(x) + " " + round(y + height - r[3]) : "") +
            "V" + round(y + r[0]) + (r[0] ? "A" + round(r[0]) + " " + round(r[0]) + " 0 0 1 " + round(x + r[0]) + " " + round(y) : "") +
            "Z"
        );
    }

    /* Write var()s out of a tile drawing's markup with the values ``lookup`` gives (or their fallbacks). */
    function resolveVars(markup, lookup) {
        return markup.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*?))?\s*\)/g, function (whole, name, fallback) {
            var value = lookup(name);
            return value || fallback || "";
        });
    }

    /* The SVG being drawn: its shapes, and the gradients, filters and tile drawings they use. */
    function Picture() {
        this.parts = [];
        this.defs = {};
        this.symbols = {};
        this.count = 0;
    }

    Picture.prototype.def = function (key, make) {
        if (!this.defs[key]) {
            var id = "mj-picture-" + ++this.count;
            this.defs[key] = { id: id, markup: make(id) };
        }
        return this.defs[key].id;
    };

    /* A gradient of hard-edged bands [from, to, colour] (px along ``length``), down (or across:
       "right" or "left") the shape that uses it. */
    Picture.prototype.bands = function (bands, length, direction) {
        var stops = [];
        bands.forEach(function (band) {
            var from = round(Math.max(0, Math.min(1, band[0] / length)) * 1000) / 1000;
            var to = round(Math.max(0, Math.min(1, band[1] / length)) * 1000) / 1000;
            [from, to].forEach(function (offset) {
                var color = band[2];
                stops.push(
                    '<stop offset="' + offset + '" stop-color="' + (color ? color.hex : "#000") + '"' +
                        (!color || color.alpha < 1 ? ' stop-opacity="' + (color ? color.alpha : 0) + '"' : "") + "/>"
                );
            });
        });
        var line = { down: 'x2="0" y2="1"', right: 'x2="1" y2="0"', left: 'x1="1" x2="0" y2="0"' }[direction || "down"];
        var body = stops.join("");
        return "url(#" + this.def("gradient " + line + body, function (id) {
            return '<linearGradient id="' + id + '" ' + line + ">" + body + "</linearGradient>";
        }) + ")";
    };

    Picture.prototype.blur = function (deviation) {
        deviation = round(deviation);
        return "url(#" + this.def("blur " + deviation, function (id) {
            return '<filter id="' + id + '" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="' + deviation + '"/></filter>';
        }) + ")";
    };

    Picture.prototype.brightness = function (amount) {
        return "url(#" + this.def("brightness " + amount, function (id) {
            var channels = ["R", "G", "B"].map(function (c) {
                return "<feFunc" + c + ' type="linear" slope="' + amount + '"/>';
            });
            // In sRGB, as CSS's brightness() works (SVG filters default to linear light).
            return '<filter id="' + id + '" color-interpolation-filters="sRGB"><feComponentTransfer>' + channels.join("") +
                "</feComponentTransfer></filter>";
        }) + ")";
    };

    Picture.prototype.dropShadow = function (dy, blur, color) {
        dy = round(dy);
        blur = round(blur);
        return "url(#" + this.def("drop " + dy + " " + blur + " " + (color && color.hex) + (color && color.alpha), function (id) {
            return (
                '<filter id="' + id + '" x="-20%" y="-20%" width="140%" height="140%">' +
                '<feGaussianBlur in="SourceAlpha" stdDeviation="' + blur / 2 + '"/><feOffset dy="' + dy + '" result="o"/>' +
                '<feFlood flood-color="' + (color ? color.hex : "#000") + '" flood-opacity="' + (color ? color.alpha : 0.35) + '"/>' +
                '<feComposite in2="o" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
            );
        }) + ")";
    };

    /* A tile drawing (or stick, or round marker) by its symbol id, ``width`` x ``height`` about
       (cx, cy), turned ``angle`` degrees. */
    Picture.prototype.use = function (id, cx, cy, width, height, angle) {
        this.symbols[id] = true;
        this.parts.push(
            '<use xlink:href="#' + id + '" x="' + round(-width / 2) + '" y="' + round(-height / 2) + '" width="' + round(width) +
                '" height="' + round(height) + '" transform="translate(' + round(cx) + " " + round(cy) + ")" +
                (angle ? " rotate(" + angle + ")" : "") + '"/>'
        );
    };

    Picture.prototype.path = function (d, fill, extra) {
        this.parts.push('<path d="' + d + '"' + fill + (extra || "") + "/>");
    };

    /* The board's own rules, as on a desktop's screen: its stylesheet without the rules for small
       screens (whose custom properties go in ``dropped``), :root as the shadow root's host, and rem
       as PICTURE_REM. */
    function boardRules(rules, dropped) {
        var parts = [];
        Array.prototype.forEach.call(rules, function (rule) {
            if (typeof CSSMediaRule !== "undefined" && rule instanceof CSSMediaRule) {
                var media = rule.media.mediaText;
                if (LEFT_OUT_MEDIA.test(media)) {
                    rule.cssText.replace(/(--[\w-]+)\s*:/g, function (whole, name) {
                        dropped[name] = true;
                        return whole;
                    });
                } else if (window.matchMedia(media).matches) {
                    parts.push(boardRules(rule.cssRules, dropped));
                }
            } else if (typeof CSSSupportsRule !== "undefined" && rule instanceof CSSSupportsRule) {
                parts.push("@supports " + rule.conditionText + "{" + boardRules(rule.cssRules, dropped) + "}");
            } else if (typeof CSSLayerBlockRule !== "undefined" && rule instanceof CSSLayerBlockRule) {
                parts.push("@layer " + rule.name + "{" + boardRules(rule.cssRules, dropped) + "}");
            } else if (
                !(typeof CSSImportRule !== "undefined" && rule instanceof CSSImportRule) &&
                !(typeof CSSFontFaceRule !== "undefined" && rule instanceof CSSFontFaceRule)
            ) {
                parts.push(rule.cssText);
            }
        });
        return parts.join("\n");
    }

    function remToPixels(css) {
        return css.replace(/(-?)(\d*\.?\d+)rem\b/g, "calc($1$2 * " + PICTURE_REM + "px)");
    }

    /* The board's stylesheet, from the page's stylesheets that style the figures: mahjong.css, and
       any with a site's own theme. */
    function boardStyles() {
        var dropped = {};
        var css = [];
        Array.prototype.forEach.call(document.styleSheets, function (sheet) {
            var rules;
            try {
                rules = sheet.cssRules;
            } catch (error) {
                return; // another site's, which isn't the board's
            }
            var styled = Array.prototype.some.call(rules, function (rule) {
                return rule.cssText.indexOf(".mahjong-") >= 0;
            });
            if (styled) css.push(boardRules(rules, dropped));
        });
        var text = remToPixels(css.join("\n")).replace(/:root\b/g, ":host");
        // Nothing moves in a picture: an animation would be caught at its start.
        text += "\n*,*::before,*::after{animation:none!important;transition:none!important}";
        return { css: text, dropped: dropped };
    }

    /* A copy of the table laid out off screen for the picture (see above): in a copy of its figure
       with the figure's classes, inline style, custom properties (but those the small-screen rules
       set), font and colour. */
    function boardLayout(table) {
        var styles = boardStyles();
        var figure = table.parentElement;
        var host = document.createElement("div");
        host.setAttribute("aria-hidden", "true");
        host.style.cssText = "position:fixed;top:0;left:-100000px;width:" + PICTURE_LAYOUT + "px;pointer-events:none";
        var root = host.attachShadow({ mode: "open" });
        var style = document.createElement("style");
        style.textContent = styles.css;
        var copy = document.createElement(figure.localName);
        copy.className = figure.className;
        if (figure.getAttribute("style")) copy.setAttribute("style", figure.getAttribute("style"));
        var computed = getComputedStyle(figure);
        for (var i = 0; i < computed.length; i++) {
            var name = computed[i];
            if (name.indexOf("--") === 0 && !styles.dropped[name]) {
                copy.style.setProperty(name, remToPixels(computed.getPropertyValue(name)));
            }
        }
        copy.style.fontFamily = computed.fontFamily;
        copy.style.color = computed.color;
        copy.style.lineHeight = String(pixels(computed.lineHeight) / pixels(computed.fontSize) || "normal");
        copy.style.setProperty("width", PICTURE_LAYOUT + "px", "important");
        copy.style.setProperty("margin", "0", "important");
        var clone = table.cloneNode(true);
        copy.appendChild(clone);
        // Rules written for the page's typeset content find it in the same place.
        var outer = copy;
        if (figure.closest(".md-typeset")) {
            outer = document.createElement("div");
            outer.className = "md-typeset";
            outer.appendChild(copy);
        }
        root.append(style, outer);
        document.body.appendChild(host);
        return { host: host, table: clone };
    }

    /* Draw the laid-out table (see boardLayout) as SVG shapes, in the order the page paints them. */
    function drawBoard(table, picture) {
        var origin = table.getBoundingClientRect();
        function box(element) {
            var rect = element.getBoundingClientRect();
            return {
                x: rect.left - origin.left + PICTURE_MARGIN,
                y: rect.top - origin.top + PICTURE_MARGIN,
                w: rect.width,
                h: rect.height,
            };
        }
        var measure = document.createElement("canvas").getContext("2d");
        // The tile drawing an element's <use> shows.
        function symbolId(element) {
            var use = element.querySelector("use");
            return use ? (use.getAttribute("xlink:href") || use.getAttribute("href") || "").replace(/^#/, "") : "";
        }

        function drawBox(element, style, angle) {
            var color = cssColor(style.backgroundColor);
            if (!color || style.visibility !== "visible") return;
            var b = box(element);
            if (!b.w || !b.h) return;
            var scale = (angle % 180 ? b.h : b.w) / pixels(style.width) || 1;
            var radius = pixels(style.borderTopLeftRadius) * scale;
            picture.path(roundedRect(b.x, b.y, b.w, b.h, [radius, radius, radius, radius]), paint("fill", color));
        }

        /* A text node's lines (as the browser broke them), each drawn upright in its seat. */
        function drawText(node, style, angle) {
            if (!node.nodeValue.trim() || style.visibility !== "visible") return;
            var color = cssColor(style.color);
            if (!color) return;
            var range = document.createRange();
            var words = [];
            var pattern = /\S+/g;
            var match;
            while ((match = pattern.exec(node.nodeValue))) {
                range.setStart(node, match.index);
                range.setEnd(node, match.index + match[0].length);
                var rect = range.getBoundingClientRect();
                if (rect.width || rect.height) words.push({ text: match[0], rect: rect });
            }
            // Which line a word's on: its place along the text's downward direction on screen.
            var line = {
                0: function (r) { return r.top; },
                90: function (r) { return -r.right; },
                180: function (r) { return -r.bottom; },
                270: function (r) { return r.left; },
            }[((angle % 360) + 360) % 360];
            var lines = [];
            words.forEach(function (word) {
                var last = lines[lines.length - 1];
                if (last && Math.abs(line(word.rect) - last.at) < 1) {
                    last.words.push(word);
                } else {
                    lines.push({ at: line(word.rect), words: [word] });
                }
            });
            var size = pixels(style.fontSize);
            measure.font = style.fontStyle + " " + style.fontWeight + " " + size + "px " + style.fontFamily;
            lines.forEach(function (entry) {
                var text = entry.words.map(function (word) {
                    return word.text;
                }).join(" ");
                var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
                entry.words.forEach(function (word) {
                    left = Math.min(left, word.rect.left);
                    top = Math.min(top, word.rect.top);
                    right = Math.max(right, word.rect.right);
                    bottom = Math.max(bottom, word.rect.bottom);
                });
                var width = angle % 180 ? bottom - top : right - left;
                var height = angle % 180 ? right - left : bottom - top;
                var metrics = measure.measureText(text);
                var ascent = metrics.fontBoundingBoxAscent || size * 0.8;
                var descent = metrics.fontBoundingBoxDescent || size * 0.2;
                // The text's box is its font's ascent and descent at the size it's drawn: the zoom.
                var scale = height / (ascent + descent) || 1;
                var cx = (left + right) / 2 - origin.left + PICTURE_MARGIN;
                var cy = (top + bottom) / 2 - origin.top + PICTURE_MARGIN;
                var numeric = style.fontVariantNumeric && style.fontVariantNumeric !== "normal"
                    ? ' style="font-variant-numeric:' + style.fontVariantNumeric + '"' : "";
                // textLength holds each run to its width on the page, so where an app draws the text in
                // another font (one that can't load the embedded fonts), runs still meet as they do here.
                picture.parts.push(
                    '<text x="' + round(-width / 2) + '" y="' + round(-height / 2 + ascent * scale) + '" textLength="' +
                        round(width) + '" lengthAdjust="spacingAndGlyphs" transform="translate(' +
                        round(cx) + " " + round(cy) + ")" + (angle ? " rotate(" + angle + ")" : "") + '" font-family="' +
                        escapeHtml(style.fontFamily) + '" font-size="' + round(size * scale) + '" font-weight="' + style.fontWeight + '"' +
                        (style.fontStyle !== "normal" ? ' font-style="' + style.fontStyle + '"' : "") + numeric +
                        paint("fill", color) + ">" + escapeHtml(text) + "</text>"
                );
            });
        }

        function drawSymbol(svg, angle) {
            var id = symbolId(svg);
            if (!id) return;
            var b = box(svg);
            if (!b.w || !b.h) return;
            picture.use(id, b.x + b.w / 2, b.y + b.h / 2, angle % 180 ? b.h : b.w, angle % 180 ? b.w : b.h, angle);
        }

        /* A tile: its face and drawing, and its 3D edge, which faces the bottom of the screen with a
           shadow below it; in the dead wall, a stack's edge; and for the other players' hidden hands,
           standing backs. (mahjong.css draws the same with box-shadows and ::before.) */
        function drawTile(tile, style, player, zoom) {
            var b = box(tile);
            if (!b.w || !b.h) return;
            var list = tile.classList;
            var angle = (PLAYER_ANGLES[player] || 0) + (list.contains("mahjong-tile-rotated") ? 90 : 0);
            var sideways = Math.abs(angle % 180) === 90;
            var scale = (sideways ? b.h : b.w) / pixels(style.width) || 1; // CSS px to picture px
            var value = function (name) {
                return style.getPropertyValue(name).trim();
            };
            var depth = pixels(value("--mahjong-tile-depth")) * zoom;
            var radius = pixels(style.borderTopLeftRadius) * scale;
            var border = pixels(style.borderTopWidth) * scale;
            var back = list.contains("mahjong-tile-back");
            var standing = list.contains("mahjong-tile-standing");
            var stacked = tile.closest(".mahjong-dora-stack");
            var wall = tile.closest(".mahjong-dora-wall");
            var sideSeat = player === "shimo" || player === "kami";
            var backShare = pixels(value("--mahjong-standing-back")) / 100; // of the face shown as back
            var colors = {
                bg: cssColor(value("--mahjong-tile-bg")),
                side: cssColor(value("--mahjong-tile-side")),
                back: cssColor(value("--mahjong-tile-back")),
                shadow: cssColor(value("--mahjong-tile-shadow")),
                wallEdge: cssColor(value("--mahjong-wall-edge")),
                face: cssColor(style.backgroundColor),
                border: cssColor(style.borderTopColor),
            };
            colors.backEdge = cssColor(value("--mahjong-tile-back-edge"));
            colors.seam =
                cssColor(value("--mahjong-wall-seam")) ||
                cssColor("color-mix(in srgb, " + value("--mahjong-tile-back") + ", black 25%)");
            if (wall) colors.border = cssColor(value("--mahjong-tile-border"));
            if (wall && back) colors.border = colors.backEdge;
            var bottom = b.y + b.h;
            var full = [radius, radius, radius, radius];
            var farCorners = [0, 0, radius, radius];

            var effects = "";
            var opacity = parseFloat(style.opacity);
            if (opacity < 1) effects += ' opacity="' + opacity + '"';
            var brightness = /brightness\(([\d.]+)\)/.exec(style.filter);
            if (brightness) effects += ' filter="' + picture.brightness(brightness[1]) + '"';
            picture.parts.push("<g" + effects + ">");

            // The edge: where it starts below the face, how long it is, its bands (from the face out),
            // and whether it casts the tile's shadow.
            var edge = null;
            var faceFill = paint("fill", colors.face);
            var corner = back ? colors.backEdge : colors.side;
            if (wall && !stacked) {
                var length = 2 * depth + zoom;
                var seam = [depth, depth + zoom, colors.seam];
                edge = {
                    start: bottom,
                    length: length,
                    bands: back
                        ? [[0, 0.35 * depth, colors.backEdge], [0.35 * depth, depth, colors.wallEdge], seam,
                           [depth + zoom, 1.35 * depth, colors.backEdge], [1.35 * depth, length, colors.wallEdge]]
                        : [[0, 0.65 * depth, colors.wallEdge], [0.65 * depth, depth, colors.backEdge], seam,
                           [depth + zoom, 1.35 * depth, colors.backEdge], [1.35 * depth, length, colors.wallEdge]],
                };
                corner = back ? colors.backEdge : colors.wallEdge;
            } else if (stacked) {
                edge = { start: bottom, length: depth, bands: [[0, 0.65 * depth, colors.wallEdge], [0.65 * depth, depth, colors.backEdge]] };
                corner = colors.wallEdge;
            } else if (standing && player === "toimen") {
                // Its back faces the viewer: no edge, just a shadow under the tile.
                picture.path(roundedRect(b.x, b.y + 4 * zoom, b.w, b.h, full), paint("fill", colors.shadow), ' filter="' + picture.blur(1.5 * zoom) + '"');
                var face = (1 - backShare) * b.h;
                faceFill = ' fill="' + picture.bands([[0, face, colors.bg], [face, b.h, colors.back]], b.h) + '"';
                corner = null;
            } else if (standing) {
                // Seen from the side: the back's band on the face's far side, and a plain edge, but
                // the end tile's, where the band carries on round the edge.
                var towards = player === "shimo" ? "right" : "left";
                var band = backShare * b.w;
                faceFill = ' fill="' + picture.bands([[0, band, colors.back], [band, b.w, colors.bg]], b.w, towards) + '"';
                var row = tile.parentElement.children;
                var end = player === "shimo" ? row[0] === tile : row[row.length - 1] === tile;
                edge = { start: bottom - border, length: depth, bands: [[0, depth, colors.side]], shadow: true };
                if (end) {
                    edge.start -= radius;
                    edge.length += radius;
                    edge.across = picture.bands(
                        [[0, border, colors.border], [border, band, colors.back], [band, b.w, colors.side]], b.w, towards
                    );
                }
                corner = colors.side;
            } else if (back && sideSeat) {
                var side = 1.2 * depth;
                edge = { start: bottom, length: side, bands: [[0, 0.35 * depth, colors.backEdge], [0.35 * depth, side, colors.side]], shadow: true };
            } else if (back) {
                edge = { start: bottom - border, length: depth, bands: [[0, 0.35 * depth, colors.backEdge], [0.35 * depth, depth, colors.side]], shadow: true };
            } else {
                edge = { start: bottom - border, length: depth, bands: [[0, 0.7 * depth, colors.side], [0.7 * depth, depth, colors.back]], shadow: true };
            }

            var edgePath = edge && roundedRect(b.x, edge.start, b.w, edge.length, farCorners);
            if (edge && edge.shadow) {
                picture.path(
                    roundedRect(b.x, edge.start + 4 * zoom, b.w, edge.length, farCorners),
                    paint("fill", colors.shadow),
                    ' filter="' + picture.blur(1.5 * zoom) + '"'
                );
            }
            // The face's own colour fills its rounded corners above the edge (a box-shadow 3px lower).
            if (corner) picture.path(roundedRect(b.x, b.y + 3 * zoom, b.w, b.h, full), paint("fill", corner));
            // The face, outlined inside its edge.
            var stroke = border || (wall ? zoom : 0);
            picture.path(
                roundedRect(b.x + stroke / 2, b.y + stroke / 2, b.w - stroke, b.h - stroke, full.map(function (r) {
                    return Math.max(0, r - stroke / 2);
                })),
                faceFill,
                stroke ? paint("stroke", colors.border) + ' stroke-width="' + round(stroke) + '"' : ""
            );
            if (edge) picture.path(edgePath, ' fill="' + (edge.across || picture.bands(edge.bands, edge.length)) + '"');
            // The drawing, in the face's padding.
            var id = !back && symbolId(tile);
            if (id) {
                var inset = (pixels(style.borderTopWidth) + pixels(style.paddingTop)) * scale;
                var width = (sideways ? b.h : b.w) - 2 * inset;
                var height = (sideways ? b.w : b.h) - 2 * inset;
                picture.use(id, b.x + b.w / 2, b.y + b.h / 2, width, height, angle);
            }
            // The latest discard's outline, just inside the face.
            if (list.contains("mahjong-tile-last")) {
                var line = pixels(style.outlineWidth) * scale;
                var offset = -pixels(style.outlineOffset) * scale - line / 2;
                picture.path(
                    roundedRect(b.x + offset, b.y + offset, b.w - 2 * offset, b.h - 2 * offset, full.map(function (r) {
                        return Math.max(0, r - offset);
                    })),
                    ' fill="none"',
                    paint("stroke", cssColor(style.outlineColor)) + ' stroke-width="' + round(line) + '"'
                );
            }
            picture.parts.push("</g>");
        }

        /* Draw an element and what's in it, in the order the page paints them: children by z-index
           (mahjong.css stacks the players, toimen's discard rows and shimocha's tiles with it), then
           source order. ``zoom`` is its parent's, times its own (the dora and status rows'). */
        function walk(element, style, player, zoom) {
            if (style.display === "none") return;
            zoom *= parseFloat(style.zoom) || 1;
            if (element.classList.contains("mahjong-player")) {
                player = POSITIONS.filter(function (position) {
                    return element.classList.contains("mahjong-player-" + position);
                })[0] || "self";
            }
            var angle = PLAYER_ANGLES[player] || 0;
            if (element.classList.contains("mahjong-tile")) return drawTile(element, style, player, zoom);
            if (element.localName === "svg") return drawSymbol(element, angle);
            var wall = element.classList.contains("mahjong-dora-wall");
            if (wall) {
                var shadow = cssColor(style.getPropertyValue("--mahjong-tile-shadow"));
                picture.parts.push('<g filter="' + picture.dropShadow(3 * zoom, 2 * zoom, shadow) + '">');
            }
            drawBox(element, style, angle);
            var layered = false;
            var children = Array.prototype.map.call(element.childNodes, function (node) {
                var entry = { node: node, z: 0 };
                if (node.nodeType === 1) {
                    entry.style = getComputedStyle(node);
                    entry.z = parseInt(entry.style.zIndex, 10) || 0;
                    layered = layered || entry.z !== 0;
                }
                return entry;
            });
            if (layered) {
                children.sort(function (a, b) {
                    return a.z - b.z; // stable: source order within a level
                });
            }
            children.forEach(function (entry) {
                if (entry.node.nodeType === 3) drawText(entry.node, style, angle);
                else if (entry.style) walk(entry.node, entry.style, player, zoom);
            });
            if (wall) picture.parts.push("</g>");
        }

        walk(table, getComputedStyle(table), null, 1);
    }

    /* The tile drawings the picture uses, with their colours written out from the board's. */
    function pictureSymbols(ids, table) {
        var style = getComputedStyle(table.querySelector(".mahjong-tile:not(.mahjong-tile-back)") || table);
        var lookup = function (name) {
            return style.getPropertyValue(name).trim();
        };
        return Object.keys(ids)
            .map(function (id) {
                var symbol = document.getElementById(id);
                if (!symbol) return "";
                symbolSerializer = symbolSerializer || new XMLSerializer();
                return resolveVars(symbolSerializer.serializeToString(symbol), lookup);
            })
            .join("");
    }

    /* A stylesheet's rules, read from the page, or fetched when it's from another site (as web
       fonts' stylesheets are) and the page won't let scripts read it. */
    function sheetRules(sheet) {
        try {
            return Promise.resolve({ rules: sheet.cssRules, base: sheet.href || location.href });
        } catch (error) {
            if (!sheet.href || typeof CSSStyleSheet === "undefined" || !CSSStyleSheet.prototype.replaceSync) {
                return Promise.resolve(null);
            }
            if (fetchedRules[sheet.href]) return fetchedRules[sheet.href];
            return (fetchedRules[sheet.href] = fetch(sheet.href)
                .then(function (response) {
                    return response.ok ? response.text() : "";
                })
                .then(function (css) {
                    var copy = new CSSStyleSheet();
                    copy.replaceSync(css);
                    return { rules: copy.cssRules, base: sheet.href };
                })
                .catch(function () {
                    return null;
                }));
        }
    }

    /* The page's font faces, from its rules and those they import or nest. */
    function collectFaces(rules, base, faces) {
        Array.prototype.forEach.call(rules, function (rule) {
            if (typeof CSSFontFaceRule !== "undefined" && rule instanceof CSSFontFaceRule) {
                faces.push({ rule: rule, base: base });
            } else if (typeof CSSImportRule !== "undefined" && rule instanceof CSSImportRule) {
                try {
                    if (rule.styleSheet) collectFaces(rule.styleSheet.cssRules, rule.styleSheet.href || base, faces);
                } catch (error) {
                    // An @import from another site, which the page doesn't let scripts read.
                }
            } else if (typeof CSSMediaRule !== "undefined" && rule instanceof CSSMediaRule) {
                if (window.matchMedia(rule.media.mediaText).matches) collectFaces(rule.cssRules, base, faces);
            } else if (rule.cssRules) {
                collectFaces(rule.cssRules, base, faces);
            }
        });
    }

    /* The font families, styles and characters the table's text uses. */
    function fontsUsed(table) {
        var used = { families: {}, italic: false, normal: false, chars: [] };
        var elements = [table].concat(Array.prototype.slice.call(table.querySelectorAll("*")));
        elements.forEach(function (element) {
            var hasText = Array.prototype.some.call(element.childNodes, function (node) {
                return node.nodeType === 3 && node.nodeValue.trim();
            });
            if (!hasText) return;
            var style = getComputedStyle(element);
            style.fontFamily.split(",").forEach(function (family) {
                used.families[family.trim().replace(/^["']|["']$/g, "").toLowerCase()] = true;
            });
            used[style.fontStyle === "normal" ? "normal" : "italic"] = true;
        });
        var seen = {};
        Array.from(table.textContent).forEach(function (char) {
            var code = char.codePointAt(0);
            if (!seen[code]) used.chars.push(code);
            seen[code] = true;
        });
        return used;
    }

    /* Whether a font face's unicode-range covers any of ``chars``. */
    function coversAny(range, chars) {
        if (!range) return true;
        return range.split(",").some(function (part) {
            var match = /u\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part);
            if (!match) return true;
            var low = parseInt(match[1].replace(/\?/g, "0"), 16);
            var high = match[2] ? parseInt(match[2], 16) : parseInt(match[1].replace(/\?/g, "f"), 16);
            return chars.some(function (code) {
                return code >= low && code <= high;
            });
        });
    }

    function dataUrl(url) {
        if (!fontData[url]) {
            fontData[url] = fetch(url)
                .then(function (response) {
                    if (!response.ok) throw new Error(response.status);
                    return response.blob();
                })
                .then(function (blob) {
                    return new Promise(function (resolve, reject) {
                        var reader = new FileReader();
                        reader.onload = function () {
                            resolve(reader.result);
                        };
                        reader.onerror = reject;
                        reader.readAsDataURL(blob);
                    });
                })
                .catch(function () {
                    return null;
                });
        }
        return fontData[url];
    }

    /* The web font faces the table's text uses, their files written in as data: URLs, so the
       picture's text looks the same wherever it's opened. */
    function pictureFonts(table) {
        var used = fontsUsed(table);
        return Promise.all(Array.prototype.map.call(document.styleSheets, sheetRules)).then(function (sheets) {
            var faces = [];
            sheets.forEach(function (sheet) {
                if (sheet) collectFaces(sheet.rules, sheet.base, faces);
            });
            var wanted = faces.filter(function (face) {
                var style = face.rule.style;
                var family = style.getPropertyValue("font-family").trim().replace(/^["']|["']$/g, "").toLowerCase();
                var italic = /italic|oblique/.test(style.getPropertyValue("font-style"));
                return used.families[family] && used[italic ? "italic" : "normal"] &&
                    coversAny(style.getPropertyValue("unicode-range"), used.chars);
            });
            return Promise.all(
                wanted.map(function (face) {
                    var urls = [];
                    var css = face.rule.cssText.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, function (whole, quote, url) {
                        if (/^data:/i.test(url)) return whole;
                        var absolute = new URL(url, face.base).href;
                        urls.push(absolute);
                        return 'url("' + absolute + '")';
                    });
                    return Promise.all(urls.map(dataUrl)).then(function (data) {
                        urls.forEach(function (url, i) {
                            css = css.split('url("' + url + '")').join(data[i] ? 'url("' + data[i] + '")' : "local(none)");
                        });
                        return css;
                    });
                })
            ).then(function (css) {
                return css.join("\n");
            });
        });
    }

    /* The page's colour behind the table: the nearest ancestor's that isn't transparent. (The table's
       own, from table_color, is drawn as the page draws it, a rounded square on top.) */
    function backgroundOf(element) {
        for (var node = element; node && node.nodeType === 1; node = node.parentElement) {
            var color = cssColor(getComputedStyle(node).backgroundColor);
            if (color) return color;
        }
        return { hex: "#ffffff", alpha: 1 };
    }

    /* The board's picture as SVG markup: a promise of {svg, width, height} (CSS px). The fonts load
       while it's drawn, and the off-screen copy leaves the page as soon as it's drawn. */
    function boardPicture(table) {
        var layout = boardLayout(table);
        var fonts = pictureFonts(layout.table);
        var drawn = document.fonts.ready.then(function () {
            var drawing = new Picture();
            drawBoard(layout.table, drawing);
            return {
                drawing: drawing,
                size: layout.table.getBoundingClientRect(),
                symbols: pictureSymbols(drawing.symbols, layout.table),
            };
        });
        var done = function () {
            layout.host.remove();
        };
        drawn.then(done, done);
        return Promise.all([drawn, fonts]).then(function (results) {
            var drawing = results[0].drawing;
            var width = Math.ceil(results[0].size.width) + 2 * PICTURE_MARGIN;
            var height = Math.ceil(results[0].size.height) + 2 * PICTURE_MARGIN;
            var defs = Object.keys(drawing.defs).map(function (key) {
                return drawing.defs[key].markup;
            });
            var svg =
                '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + width +
                '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">' +
                "<defs>" + (results[1] ? "<style>" + escapeHtml(results[1]) + "</style>" : "") + results[0].symbols +
                defs.join("") + "</defs>" +
                '<rect width="' + width + '" height="' + height + '"' + paint("fill", backgroundOf(table.parentElement)) + "/>" +
                drawing.parts.join("") + "</svg>";
            return { svg: svg, width: width, height: height };
        });
    }

    /* An SVG (``width`` x ``height`` CSS px) drawn to a PNG PICTURE_WIDTH pixels wide. */
    function rasterize(svg, width, height) {
        var scale = PICTURE_WIDTH / width;
        return new Promise(function (resolve, reject) {
            var image = new Image();
            image.onload = function () {
                var draw = function () {
                    try {
                        var canvas = document.createElement("canvas");
                        canvas.width = PICTURE_WIDTH;
                        canvas.height = Math.round(height * scale);
                        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
                        canvas.toBlob(function (blob) {
                            if (blob) resolve(blob);
                            else reject(new Error("The canvas made no PNG"));
                        }, "image/png");
                    } catch (error) {
                        reject(error);
                    }
                };
                // WebKit may draw an SVG before its fonts are ready: wait for the decode.
                if (image.decode) image.decode().then(draw, draw);
                else draw();
            };
            image.onerror = function () {
                reject(new Error("The board's picture didn't load"));
            };
            image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        });
    }

    /* The viewer: wires a figure's controls to its steps. */
    function Viewer(figure) {
        this.figure = figure;
        this.data = expandSteps(JSON.parse(figure.querySelector("script.mahjong-paifu-data").textContent));
        this.board = new Board(this.data);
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
        this.share = figure.querySelector(".mahjong-paifu-share");
        this.shareButton = figure.querySelector('[data-paifu="share"]');
        this.shareMenu = figure.querySelector(".mahjong-paifu-share-menu");
        this.shareLabel = this.shareButton.title; // shown again after an item's message
        this.outsideClick = null; // set in bind
        this.doneTimer = null;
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
        if (seat === this.pov || !(seat >= 0 && seat < playerCount(this.data))) return;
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

    /* Open (or with ``open`` false, close) the share menu; opening it focuses its first item. */
    /* Open or close the share menu. While it's open, a click anywhere else closes it. */
    Viewer.prototype.toggleShare = function (open) {
        if (open === undefined) open = this.shareMenu.hidden;
        this.shareMenu.hidden = !open;
        this.shareButton.setAttribute("aria-expanded", String(open));
        document[open ? "addEventListener" : "removeEventListener"]("click", this.outsideClick);
        if (open) this.shareMenu.querySelector('[role="menuitem"]').focus();
    };

    /* Close the share menu after an item, back on its button, and say how it went: the button
       shows ``label`` for a moment, and its check if ``done``. */
    Viewer.prototype.shared = function (label, done) {
        var button = this.shareButton;
        var shareLabel = this.shareLabel;
        var name = function (text) {
            button.title = text;
            button.setAttribute("aria-label", text);
        };
        button.classList.toggle("is-done", Boolean(done));
        name(label);
        clearTimeout(this.doneTimer);
        this.doneTimer = setTimeout(function () {
            button.classList.remove("is-done");
            name(shareLabel);
        }, 1500);
    };

    Viewer.prototype.closeShare = function () {
        this.toggleShare(false);
        this.shareButton.focus();
    };

    /* Put a link to the step shown in the address bar, and on the clipboard where the browser
       allows it. */
    Viewer.prototype.copyLink = function () {
        var self = this;
        var hash = "#" + this.figure.id + "/" + roundName(this.data.rounds[this.round]) + "/" + (this.step + 1);
        var url = location.href.split("#")[0] + hash;
        this.closeShare();
        // Replacing the address doesn't fire hashchange, so the page stays where it is.
        history.replaceState(history.state, "", url);
        copyText(url).then(function (copied) {
            self.shared(copied ? "Link copied" : "Link in the address bar", true);
        });
    };

    /* Put the POV's hand at the step shown on the clipboard, as a figure's source. */
    Viewer.prototype.copyNotation = function () {
        var self = this;
        this.closeShare();
        copyText(handNotation(this.data, this.round, this.step, this.pov)).then(function (copied) {
            self.shared(copied ? "Hand copied" : "Couldn't copy the hand", copied);
        });
    };

    /* Save a picture of the board at the step shown, as a PNG or (``type`` "svg") an SVG, named for
       the viewer, round and step. */
    Viewer.prototype.savePicture = function (type) {
        var self = this;
        var name = this.figure.id + "-" + roundName(this.data.rounds[this.round]) + "-" + (this.step + 1) + "." + type;
        this.closeShare();
        boardPicture(this.figure.querySelector(".mahjong-table"))
            .then(function (picture) {
                if (type === "svg") return new Blob([picture.svg], { type: "image/svg+xml" });
                return rasterize(picture.svg, picture.width, picture.height);
            })
            .then(
                function (blob) {
                    download(blob, name);
                    self.shared("Picture saved", true);
                },
                function (error) {
                    console.error("pymdownx-mahjong: couldn't save the board's picture", error);
                    self.shared("Couldn't save the picture", false);
                }
            );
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
            share: function () {
                self.toggleShare();
            },
            link: function () {
                self.copyLink();
            },
            png: function () {
                self.savePicture("png");
            },
            svg: function () {
                self.savePicture("svg");
            },
            notation: function () {
                self.copyNotation();
            },
        };
        this.figure.querySelectorAll("[data-paifu]").forEach(function (button) {
            button.addEventListener("click", actions[button.getAttribute("data-paifu")]);
        });
        // The share menu: arrows move between its items, Escape (or Tab away) closes it, and none
        // of its keys reach the viewer's shortcuts.
        this.share.addEventListener("keydown", function (event) {
            if (self.shareMenu.hidden) return;
            var items = Array.prototype.slice.call(self.shareMenu.querySelectorAll('[role="menuitem"]'));
            var at = items.indexOf(document.activeElement);
            var to = {
                ArrowDown: at + 1,
                ArrowUp: at < 0 ? items.length - 1 : at - 1,
                Home: 0,
                End: items.length - 1,
            }[event.key];
            if (event.key === "Escape") {
                self.closeShare();
            } else if (event.key === "Tab") {
                self.toggleShare(false);
                return;
            } else if (to !== undefined) {
                items[(to + items.length) % items.length].focus();
            } else if (event.key !== "Enter" && event.key !== " ") {
                return;
            } else {
                event.stopPropagation();
                return; // the focused item's own click
            }
            event.preventDefault();
            event.stopPropagation();
        });
        // A click anywhere else closes it (toggleShare listens for one while it's open).
        this.outsideClick = function (event) {
            if (!self.figure.isConnected || !self.share.contains(event.target)) self.toggleShare(false);
        };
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
            var positions = positionsOf(self.data);
            for (var offset = 0; offset < positions.length; offset++) {
                if (player.classList.contains("mahjong-player-" + positions[offset])) {
                    return self.setPov((self.pov + offset) % positions.length);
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
            var inset = pixels(getComputedStyle(self.lanes).getPropertyValue("--mahjong-paifu-inset"));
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
        // 1-4: the seats, in the log's order (1-3 with 3 players).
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
        // Most steps change one player: swap only the parts (the dora row, each player) whose markup
        // changed, so the browser styles and lays out just those again.
        var parts = Array.prototype.slice.call(fresh.children);
        var current = table.children;
        var same =
            current.length === parts.length &&
            table.childNodes.length === current.length &&
            fresh.childNodes.length === parts.length;
        parts.forEach(function (part) {
            part.mahjongMarkup = part.outerHTML;
        });
        if (same) {
            for (var i = 0; i < parts.length; i++) {
                if (current[i].mahjongMarkup !== parts[i].mahjongMarkup) table.replaceChild(parts[i], current[i]);
            }
        } else {
            table.replaceChildren.apply(table, Array.prototype.slice.call(fresh.childNodes));
        }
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
        // A player kept from the step before may still have its outline.
        var marked = this.figure.querySelectorAll(".mahjong-table .mahjong-tile-last");
        for (var i = 0; i < marked.length; i++) marked[i].classList.remove("mahjong-tile-last");
        if (!step.l) return;
        var positions = positionsOf(this.data);
        var position = positions[(step.l[0] - this.pov + positions.length) % positions.length];
        var tiles = this.figure.querySelectorAll(".mahjong-player-" + position + " .mahjong-discards .mahjong-tile");
        if (tiles[step.l[1]]) tiles[step.l[1]].classList.add("mahjong-tile-last");
    };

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
            handNotation: handNotation,
            resolveVars: resolveVars,
            roundedRect: roundedRect,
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
